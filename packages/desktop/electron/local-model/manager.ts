import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statfsSync, statSync } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { LOCAL_MODEL_CATALOG, listUsableModels, selectLocalModel, planSelfRepair } from './catalog';
import { detectHardware } from './hardware';
import { planLaunch, evaluatePerformance, type LaunchPlan, type PerfSample } from './tuner';
import { resolveRuntime, selectBackend, serverBinaryName, modelUrl, assetUrl } from './runtime-assets';
import { buildOpenClawPatch, localBaseUrl } from './provider';
import type { HardwareProfile, LocalModelSpec } from './types';

export type LocalModelState = 'idle' | 'checking' | 'downloading' | 'starting' | 'ready' | 'error';

export interface LocalModelStatus {
  state: LocalModelState;
  message: string;
  progress: number;
  modelId?: string;
  modelLabel?: string;
  port?: number;
  baseUrl?: string;
  hardware?: HardwareProfile;
  error?: string;
}

export interface ManagerOptions {
  /** Directory for runtime, weights and logs. Usually app.getPath('userData')/local-model. */
  dataDir: string;
  /** Persist the provider patch (openclaw.json) when the server is ready. */
  onProviderReady?: (patch: ReturnType<typeof buildOpenClawPatch>, port: number) => Promise<void> | void;
  logger?: (line: string) => void;
}

const HEALTH_TIMEOUT_MS = 120_000;
const HEALTH_POLL_MS = 750;
/** Abort a download that stops making progress (proxies often leave the socket open). */
const DOWNLOAD_IDLE_TIMEOUT_MS = 60_000;
const DOWNLOAD_ATTEMPTS = 5;

function log(o: ManagerOptions, line: string) {
  o.logger?.(line);
}

/** Free space in GB for a path's volume, or null when it cannot be measured. */
export function freeSpaceGb(dir: string): number | null {
  try {
    const stats = statfsSync(dir);
    return (stats.bavail * stats.bsize) / 1024 ** 3;
  } catch {
    return null;
  }
}

/** Preferred port range so the provider URL stays stable across app launches. */
const LOCAL_MODEL_PORT_BASE = 51888;

function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}

async function findLocalModelPort(offset = 0): Promise<number> {
  for (let i = offset; i < offset + 20; i++) {
    const port = LOCAL_MODEL_PORT_BASE + i;
    if (await isPortFree(port)) return port;
  }
  return findFreePort();
}

async function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      srv.close(() => (port ? resolve(port) : reject(new Error('no free port'))));
    });
  });
}

/** Follow redirects (GitHub releases and Hugging Face both redirect to a CDN). */
function openStreamNode(url: string, rangeStart = 0, redirects = 0): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    if (redirects > 6) {
      reject(new Error(`too many redirects: ${url}`));
      return;
    }
    const lib = url.startsWith('https:') ? https : http;
    const headers: Record<string, string> = { 'User-Agent': 'WorkFlow-LocalModel/1.0' };
    if (rangeStart > 0) headers.Range = `bytes=${rangeStart}-`;
    const req = lib.get(url, { headers }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        openStreamNode(new URL(res.headers.location, url).toString(), rangeStart, redirects + 1).then(resolve, reject);
        return;
      }
      resolve(res);
    });
    req.on('error', reject);
    req.setTimeout(60_000, () => req.destroy(new Error('download timeout')));
  });
}

interface FetchResponse {
  statusCode: number;
  headers: Record<string, string | string[] | undefined>;
  body: http.IncomingMessage;
}

/** Read the OS proxy: env vars first, then the Windows Internet Settings registry. */
export function resolveProxyUrl(): string | null {
  const env =
    process.env.HTTPS_PROXY || process.env.https_proxy ||
    process.env.HTTP_PROXY || process.env.http_proxy ||
    process.env.ALL_PROXY || process.env.all_proxy;
  if (env) return env;
  if (process.platform !== 'win32') return null;
  try {
    const out = execFileSync(
      'reg',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', 'ProxyServer'],
      { encoding: 'utf8', windowsHide: true },
    );
    const line = out.split(/\r?\n/).find((l) => /ProxyServer\s+REG_SZ/i.test(l));
    const value = line?.split(/REG_SZ\s+/i)[1]?.trim();
    if (!value) return null;
    const httpsEntry = value.split(';').map((s) => s.trim()).find((s) => /^https=/i.test(s));
    return `http://${httpsEntry ? httpsEntry.split('=')[1] : value}`;
  } catch {
    return null;
  }
}

function proxyAgent(proxy: string | null): unknown {
  if (!proxy) return undefined;
  try {
    // Lazily required so unit tests never load the agent.
    const { HttpsProxyAgent } = require('https-proxy-agent');
    return new HttpsProxyAgent(proxy);
  } catch {
    return undefined;
  }
}

async function requestUrl(
  url: string,
  headers: Record<string, string>,
  proxy: string | null,
  redirects = 0,
): Promise<http.IncomingMessage> {
  if (redirects > 6) throw new Error(`too many redirects: ${url}`);
  const isHttps = url.startsWith('https:');

  return new Promise((resolve, reject) => {
    const lib = isHttps ? https : http;
    const options: Record<string, unknown> = { headers };
    const agent = isHttps ? proxyAgent(proxy) : undefined;
    if (agent) options.agent = agent;
    const req = lib.get(url, options, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        requestUrl(new URL(res.headers.location, url).toString(), headers, proxy, redirects + 1).then(resolve, reject);
        return;
      }
      resolve(res);
    });
    req.on('error', reject);
    req.setTimeout(60_000, () => req.destroy(new Error(`download timeout: ${url}`)));
  });
}

async function openStream(url: string, rangeStart = 0): Promise<FetchResponse> {
  const headers: Record<string, string> = { 'User-Agent': 'WorkFlow-LocalModel/1.0' };
  if (rangeStart > 0) headers.Range = `bytes=${rangeStart}-`;
  const proxy = resolveProxyUrl();
  const res = await requestUrl(url, headers, proxy);
  return { statusCode: res.statusCode ?? 0, headers: res.headers, body: res };
}

/** A 206 response must start exactly at the byte offset we already have on disk. */
function contentRangeMatches(headers: Record<string, string | string[] | undefined>, start: number): boolean {
  const raw = headers['content-range'];
  if (raw == null) return false;
  const match = /bytes\s+(\d+)-/i.exec(String(raw));
  return match !== null && Number(match[1]) === start;
}

/** Resumable download: keeps a .part file and continues from its size. */
export async function downloadFile(
  url: string,
  dest: string,
  onProgress?: (received: number, total: number) => void,
): Promise<void> {
  const part = `${dest}.part`;
  let start = existsSync(part) ? statSync(part).size : 0;

  let res = await openStream(url, start);
  if (start > 0 && res.statusCode === 416) {
    // Nothing left to fetch.
    res.body.resume();
    renameSync(part, dest);
    return;
  }
  if (start > 0 && (res.statusCode === 200 || (res.statusCode === 206 && !contentRangeMatches(res.headers, start)))) {
    // Server ignored or mangled the Range header → restart from zero instead of
    // appending mismatched bytes onto an existing partial file.
    res.body.resume();
    rmSync(part, { force: true });
    start = 0;
    res = await openStream(url, 0);
  }
  if (!res.statusCode || res.statusCode >= 400) {
    res.body.resume();
    throw new Error(`HTTP ${res.statusCode} for ${url}`);
  }

  const contentLength = Number(res.headers['content-length'] || 0);
  const total = contentLength + start;
  const out = createWriteStream(part, { flags: start > 0 ? 'a' : 'w' });
  let received = start;
  let settled = false;
  let idleTimer: NodeJS.Timeout | null = null;

  await new Promise<void>((resolve, reject) => {
    const clearIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = null;
    };
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      clearIdle();
      try { res.body.unpipe(out); } catch { /* ignore */ }
      res.body.destroy();
      if (out.destroyed) {
        reject(err);
        return;
      }
      let rejected = false;
      const finishReject = () => {
        if (rejected) return;
        rejected = true;
        reject(err);
      };
      out.once('close', finishReject);
      out.destroy();
      // Never leave the retry loop running while the fd is still open.
      setTimeout(finishReject, 1000).unref?.();
    };
    const succeed = () => {
      if (settled) return;
      settled = true;
      clearIdle();
      resolve();
    };
    const arm = () => {
      clearIdle();
      idleTimer = setTimeout(() => fail(new Error(`download stalled: ${url}`)), DOWNLOAD_IDLE_TIMEOUT_MS);
    };
    let finished = false;
    res.body.on('data', (chunk: Buffer) => {
      received += chunk.length;
      arm();
      onProgress?.(received, total);
    });
    res.body.on('error', (err: Error) => fail(err));
    res.body.on('aborted', () => fail(new Error(`download aborted: ${url}`)));
    out.on('error', (err: Error) => fail(err));
    out.on('finish', () => {
      finished = true;
    });
    out.on('close', () => {
      if (finished) succeed();
      else fail(new Error(`write stream closed early: ${part}`));
    });
    res.body.pipe(out);
    arm();
  });

  if (contentLength > 0 && received < total) {
    throw new Error(`incomplete download: ${received}/${total}`);
  }
  renameSync(part, dest);
}

export function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(file);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * Resolve the LFS sha256 that Hugging Face publishes for a repo file.
 * Returns null when the API is unreachable (e.g. offline) so downloads can
 * still proceed; the GGUF header check remains as a fallback guard.
 */
export async function fetchHfFileSha256(hfRepo: string, file: string): Promise<string | null> {
  try {
    const url = `https://huggingface.co/api/models/${hfRepo}/tree/main`;
    const res = await requestUrl(url, { 'User-Agent': 'WorkFlow-LocalModel/1.0' }, resolveProxyUrl());
    if ((res.statusCode ?? 0) !== 200) {
      res.resume();
      return null;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of res) chunks.push(Buffer.from(chunk));
    const list = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Array<{ path?: string; lfs?: { oid?: string } }>;
    if (!Array.isArray(list)) return null;
    const oid = list.find((item) => item?.path === file)?.lfs?.oid;
    return typeof oid === 'string' && /^[a-f0-9]{64}$/i.test(oid) ? oid.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** Retry a download with resume, so a proxy dropping one socket cannot dead-end first-run setup. */
export async function downloadWithRetry(
  url: string,
  dest: string,
  onProgress?: (received: number, total: number) => void,
  verify?: { sha256?: string | null; requireGguf?: boolean },
): Promise<void> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= DOWNLOAD_ATTEMPTS; attempt++) {
    try {
      await downloadFile(url, dest, onProgress);
      if (verify?.sha256) {
        const actual = await sha256File(dest);
        if (actual.toLowerCase() !== verify.sha256.toLowerCase()) {
          // The bytes on disk are not the bytes upstream published (a proxy or
          // a dropped/resumed socket can silently corrupt a large file). Start
          // over cleanly instead of handing a broken GGUF to llama-server.
          rmSync(dest, { force: true });
          rmSync(`${dest}.part`, { force: true });
          throw new Error(`checksum mismatch for ${path.basename(dest)} (got ${actual.slice(0, 12)}…, expected ${verify.sha256.slice(0, 12)}…)`);
        }
      }
      if (verify?.requireGguf && !(await hasGgufHeader(dest))) {
        rmSync(dest, { force: true });
        throw new Error(`${path.basename(dest)} is not a valid GGUF file`);
      }
      return;
    } catch (err) {
      lastError = err;
      if (attempt < DOWNLOAD_ATTEMPTS) {
        await new Promise((r) => setTimeout(r, 1_000 * attempt));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function hasGgufHeader(file: string): Promise<boolean> {
  try {
    if (!existsSync(file) || statSync(file).size < 8) return false;
    const handle = await fs.open(file, 'r');
    try {
      const buffer = Buffer.alloc(4);
      const { bytesRead } = await handle.read(buffer, 0, 4, 0);
      return bytesRead === 4 && buffer.toString('ascii') === 'GGUF';
    } finally {
      await handle.close();
    }
  } catch {
    return false;
  }
}

async function extractArchive(archivePath: string, destDir: string, kind: 'zip' | 'tar.gz'): Promise<void> {
  mkdirSync(destDir, { recursive: true });
  const platform = process.platform;
  const run = (cmd: string, args: string[]) =>
    new Promise<void>((resolve, reject) => {
      const child = spawn(cmd, args, { windowsHide: true });
      let stderr = '';
      child.stderr.on('data', (b) => (stderr += String(b)));
      child.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(stderr || `${cmd} exited ${code}`))));
    });

  if (kind === 'zip') {
    if (platform === 'win32') {
      await run('powershell.exe', [
        '-NoProfile',
        '-Command',
        `Expand-Archive -LiteralPath "${archivePath}" -DestinationPath "${destDir}" -Force`,
      ]);
    } else {
      await run('unzip', ['-o', archivePath, '-d', destDir]);
    }
    return;
  }
  await run('tar', ['-xzf', archivePath, '-C', destDir]);
}

function httpGetStatus(url: string, timeoutMs = 3000): Promise<number> {
  return new Promise((resolve) => {
    // Send the local bearer token: harmless on /health, required if a build
    // protects it behind --api-key.
    const req = http.get(url, { timeout: timeoutMs, headers: { Authorization: 'Bearer local' } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('timeout', () => {
      req.destroy();
      resolve(0);
    });
    req.on('error', () => resolve(0));
  });
}

function findServerBinary(root: string, platform: HardwareProfile['platform']): string | null {
  const name = serverBinaryName(platform);
  const candidates = [
    path.join(root, name),
    path.join(root, 'build', 'bin', name),
    path.join(root, 'bin', name),
  ];
  return candidates.find((p) => existsSync(p)) ?? null;
}

export class LocalModelManager extends EventEmitter {
  private readonly opts: ManagerOptions;
  private status: LocalModelStatus = { state: 'idle', message: 'Not started', progress: 0 };
  private child: ChildProcess | null = null;
  private plan: LaunchPlan | null = null;
  private currentModel: LocalModelSpec | null = null;
  private perfWindow: PerfSample[] = [];
  private ensurePromise: Promise<LocalModelStatus> | null = null;

  constructor(opts: ManagerOptions) {
    super();
    this.opts = opts;
  }

  getStatus(): LocalModelStatus {
    return { ...this.status };
  }

  private setStatus(next: Partial<LocalModelStatus>) {
    this.status = { ...this.status, ...next };
    this.emit('status', this.getStatus());
  }

  private dir(...parts: string[]): string {
    return path.join(this.opts.dataDir, ...parts);
  }

  /**
   * Weights are large (2-35 GB). If the configured volume is too small, move the
   * data directory to another fixed drive with enough space instead of failing
   * halfway through a download.
   */
  private ensureCapacity(requiredGb: number): void {
    const current = freeSpaceGb(this.opts.dataDir);
    if (current === null || current >= requiredGb) return;

    if (process.platform === 'win32') {
      for (const letter of 'DEFGHIJKLMNOPQRSTUVWXYZ') {
        const root = `${letter}:\\`;
        if (!existsSync(root)) continue;
        const free = freeSpaceGb(root);
        if (free !== null && free >= requiredGb) {
          const next = path.join(root, 'WorkFlowData', 'local-model');
          mkdirSync(next, { recursive: true });
          log(this.opts, `[local-model] data dir moved to ${next} (${free.toFixed(1)} GB free)`);
          this.opts.dataDir = next;
          return;
        }
      }
    }

    throw new Error(
      `磁盘空间不足 / Not enough disk space: need ~${requiredGb.toFixed(1)} GB, ` +
        `only ${current.toFixed(1)} GB free on ${this.opts.dataDir}`,
    );
  }

  private async ensureRuntime(hw: HardwareProfile, backend: ReturnType<typeof selectBackend>): Promise<string> {
    const bundle = resolveRuntime(hw, backend);
    const targetDir = this.dir('runtime', bundle.main.replace(/\.(zip|tar\.gz)$/, ''));
    const marker = path.join(targetDir, '.workflow-runtime-ok');
    const existing = findServerBinary(targetDir, hw.platform);
    // A lone llama-server.exe is not enough: an interrupted install can leave it
    // without the CUDA runtime DLLs, which makes llama.cpp silently fall back to
    // the CPU. Only the completion marker makes the install reusable.
    if (existing && existsSync(marker)) return existing;

    mkdirSync(targetDir, { recursive: true });
    const downloads = this.dir('downloads');
    mkdirSync(downloads, { recursive: true });

    const archive = path.join(downloads, bundle.main);
    if (!existsSync(archive)) {
      log(this.opts, `[local-model] downloading runtime ${bundle.main}`);
      await downloadWithRetry(assetUrl(bundle.main), archive, (received, total) => {
        this.setStatus({ state: 'downloading', message: 'Downloading llama.cpp runtime', progress: total ? received / total : 0 });
      });
    }
    await extractArchive(archive, targetDir, bundle.archive);
    this.setStatus({ state: 'downloading', message: 'Installing llama.cpp runtime', progress: 0.99 });

    for (const extra of bundle.extras) {
      const extraArchive = path.join(downloads, extra);
      if (!existsSync(extraArchive)) {
        log(this.opts, `[local-model] downloading runtime extra ${extra}`);
        this.setStatus({ state: 'downloading', message: 'Downloading CUDA runtime', progress: 0 });
        await downloadWithRetry(assetUrl(extra), extraArchive);
      }
      await extractArchive(extraArchive, targetDir, 'zip');
    }

    if (backend === 'cuda') {
      const files = await fs.readdir(targetDir, { recursive: true }) as string[];
      const hasCudart = files.some((f) => /(^|[\\/])cudart64[^\\/]*\.dll$/i.test(String(f)));
      if (!hasCudart) {
        throw new Error('CUDA runtime DLLs are missing from the llama.cpp bundle');
      }
    }

    const found = findServerBinary(targetDir, hw.platform);
    if (!found) throw new Error(`llama-server not found after extracting ${bundle.main}`);
    if (hw.platform !== 'win32') {
      await fs.chmod(found, 0o755).catch(() => undefined);
    }
    await fs.writeFile(marker, 'ok', 'utf8').catch(() => undefined);
    return found;
  }

  /**
   * A GGUF left by an interrupted or concurrently-corrupted download still has
   * the right size, so size alone cannot prove it is intact. Once per file we
   * compare the upstream LFS sha256 (when Hugging Face is reachable) and drop
   * the file if it does not match; a sidecar marker makes later launches fast.
   */
  private async verifyExistingModel(spec: LocalModelSpec, modelPath: string, marker: string, expectedSha: string | null): Promise<boolean> {
    if (existsSync(marker) && existsSync(modelPath) && await hasGgufHeader(modelPath)) return true;
    if (!(await hasGgufHeader(modelPath))) return false;
    if (!expectedSha) return true;
    const actual = await sha256File(modelPath);
    if (actual.toLowerCase() !== expectedSha.toLowerCase()) {
      log(this.opts, `[local-model] existing ${spec.ggufFile} failed checksum (${actual.slice(0, 12)}… != ${expectedSha.slice(0, 12)}…); re-downloading`);
      return false;
    }
    await fs.writeFile(marker, actual, 'utf8').catch(() => undefined);
    return true;
  }

  private async ensureModel(spec: LocalModelSpec): Promise<{ modelPath: string; mmprojPath: string | null }> {
    const modelDir = this.dir('models');
    mkdirSync(modelDir, { recursive: true });
    const modelPath = path.join(modelDir, spec.ggufFile);
    const marker = `${modelPath}.verified`;
    const expectedSha = await fetchHfFileSha256(spec.hfRepo, spec.ggufFile);
    let intact = existsSync(modelPath) ? await this.verifyExistingModel(spec, modelPath, marker, expectedSha) : false;
    if (!intact) {
      rmSync(modelPath, { force: true });
      rmSync(marker, { force: true });
      log(this.opts, `[local-model] downloading weights ${spec.hfRepo}/${spec.ggufFile}${expectedSha ? ` (sha256 ${expectedSha.slice(0, 12)}…)` : ''}`);
      await downloadWithRetry(
        modelUrl(spec),
        modelPath,
        (received, total) => {
          this.setStatus({ state: 'downloading', message: `Downloading ${spec.label}`, progress: total ? received / total : 0 });
        },
        { sha256: expectedSha, requireGguf: true },
      );
      await fs.writeFile(marker, expectedSha || 'gguf-header-ok', 'utf8').catch(() => undefined);
    }
    let mmprojPath: string | null = null;
    if (spec.multimodal && spec.mmprojFile) {
      mmprojPath = path.join(modelDir, spec.mmprojFile);
      if (!existsSync(mmprojPath)) {
        await downloadWithRetry(modelUrl(spec, spec.mmprojFile), mmprojPath, undefined, {
          sha256: await fetchHfFileSha256(spec.hfRepo, spec.mmprojFile),
          requireGguf: true,
        });
      }
    }
    return { modelPath, mmprojPath };
  }

  private async startServer(
    binary: string,
    hw: HardwareProfile,
    spec: LocalModelSpec,
    modelPath: string,
    mmprojPath: string | null,
    startStep = 0,
  ): Promise<LaunchPlan> {
    let lastError: Error | null = null;

    for (let step = Math.max(0, Math.min(3, startStep)); step <= 3; step++) {
      // A fresh port per attempt: the previous llama-server needs a moment to
      // release its socket after being killed. Prefer the stable port range so
      // the provider URL written to openclaw.json survives restarts.
      const port = await findLocalModelPort(step * 2);
      const plan = planLaunch(hw, spec, { port, modelPath, mmprojPath, step });
      log(this.opts, `[local-model] starting ${spec.id} step ${step} ctx ${plan.ctx} port ${port}`);
      const child = spawn(binary, plan.args, {
        cwd: path.dirname(modelPath),
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, LLAMA_LOG_LEVEL: 'info' },
      });
      this.child = child;
      child.stderr?.on('data', (b) => log(this.opts, `[llama-server] ${String(b).trimEnd()}`));
      child.stdout?.on('data', (b) => log(this.opts, `[llama-server] ${String(b).trimEnd()}`));

      const healthy = await this.waitForHealth(port, child);
      if (healthy) {
        this.plan = plan;
        this.currentModel = spec;
        return plan;
      }
      lastError = new Error(`llama-server did not become healthy at step ${step}`);
      this.stopChild();
    }
    throw lastError ?? new Error('failed to start local model');
  }

  private async waitForHealth(port: number, child: ChildProcess): Promise<boolean> {
    const deadline = Date.now() + HEALTH_TIMEOUT_MS;
    let exited = false;
    child.once('exit', () => (exited = true));
    while (Date.now() < deadline) {
      if (exited) return false;
      const code = await httpGetStatus(`http://127.0.0.1:${port}/health`);
      if (code === 200) return true;
      await new Promise((r) => setTimeout(r, HEALTH_POLL_MS));
    }
    return false;
  }

  /** Ensure the local model is downloaded, running and wired into openclaw.json. */
  ensure(overrideModelId?: string): Promise<LocalModelStatus> {
    // Concurrent callers (app auto-start, setup wizard, the "start" button) must
    // share one run: two parallel downloads write to the same .part file and
    // silently corrupt the weights.
    if (this.ensurePromise) return this.ensurePromise;
    this.ensurePromise = this.ensureInner(overrideModelId).finally(() => {
      this.ensurePromise = null;
    });
    return this.ensurePromise;
  }

  private async ensureInner(overrideModelId?: string): Promise<LocalModelStatus> {
    try {
      if (
        !overrideModelId
        && this.status.state === 'ready'
        && this.child
        && !this.child.killed
        && this.plan
        && this.status.port
      ) {
        const code = await httpGetStatus(`http://127.0.0.1:${this.status.port}/health`, 1500);
        if (code === 200) return this.getStatus();
      }
      this.setStatus({ state: 'checking', message: 'Detecting hardware', progress: 0, error: undefined });
      const hw = detectHardware();
      const backend = selectBackend(hw);
      const selection = selectLocalModel(hw);
      let spec =
        (overrideModelId
          ? LOCAL_MODEL_CATALOG.find((m) => m.id === overrideModelId)
          : selection.model) ?? selection.model;

      // Weights + runtime + scratch space. Relocates to another drive when the
      // default data directory has too little room.
      this.ensureCapacity(spec.downloadSizeGb + 3);

      this.setStatus({
        state: 'downloading',
        message: selection.reason,
        hardware: hw,
        modelId: spec.id,
        modelLabel: spec.label,
      });

      // Never run two llama-server instances side by side.
      this.stopChild();

      const binary = await this.ensureRuntime(hw, backend);

      // A missing/renamed upstream repo must not dead-end the feature: fall back
      // to the next usable tier that downloads successfully.
      let resolved = spec;
      let paths: { modelPath: string; mmprojPath: string | null };
      try {
        paths = await this.ensureModel(resolved);
      } catch (err) {
        const alternatives = listUsableModels(hw, 'balanced').filter((m) => m.id !== spec.id);
        let recovered: { spec: LocalModelSpec; paths: { modelPath: string; mmprojPath: string | null } } | null = null;
        for (const alt of alternatives) {
          try {
            this.setStatus({ message: `${spec.label} source unavailable, trying ${alt.label}`, modelId: alt.id, modelLabel: alt.label });
            recovered = { spec: alt, paths: await this.ensureModel(alt) };
            break;
          } catch {
            // Try the next smaller tier.
          }
        }
        if (!recovered) throw err;
        resolved = recovered.spec;
        paths = recovered.paths;
      }
      const { modelPath, mmprojPath } = paths;
      spec = resolved;

      this.setStatus({ state: 'starting', message: 'Starting llama-server', progress: 1 });
      const plan = await this.startServer(binary, hw, spec, modelPath, mmprojPath);

      const patch = buildOpenClawPatch(plan.port, spec, plan.ctx);
      await this.opts.onProviderReady?.(patch, plan.port);

      this.setStatus({
        state: 'ready',
        message: `Ready (${plan.ctx} ctx, ${backend})`,
        progress: 1,
        port: plan.port,
        baseUrl: localBaseUrl(plan.port),
      });
      return this.getStatus();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.setStatus({ state: 'error', message, error: message, progress: 0 });
      return this.getStatus();
    }
  }

  /**
   * Feed live latency/throughput samples. Returns what the caller should do:
   * retune parameters, switch to a smaller model, or keep running.
   */
  recordPerformance(sample: PerfSample): 'ok' | 'tune' | 'downgrade' | 'exhausted' {
    this.perfWindow.push(sample);
    if (this.perfWindow.length > 8) this.perfWindow.shift();
    const avg: PerfSample = {
      samples: sample.samples,
      firstTokenMs: this.perfWindow.reduce((s, x) => s + x.firstTokenMs, 0) / this.perfWindow.length,
      tokensPerSec: this.perfWindow.reduce((s, x) => s + x.tokensPerSec, 0) / this.perfWindow.length,
    };
    const verdict = evaluatePerformance(avg);
    if (verdict !== 'downgrade') return verdict;
    if (this.plan && this.plan.step < 3) return 'tune';
    if (this.currentModel && planSelfRepair(this.currentModel, detectHardware())) return 'downgrade';
    return 'exhausted';
  }

  /** Restart with a smaller tuning step (same model). */
  async retune(): Promise<LocalModelStatus> {
    if (!this.plan) return this.getStatus();
    const { model, step } = this.plan;
    this.stopChild();
    const hw = detectHardware();
    const modelPath = path.join(this.dir('models'), model.ggufFile);
    const mmprojPath = model.mmprojFile ? path.join(this.dir('models'), model.mmprojFile) : null;
    const binary = await this.ensureRuntime(hw, selectBackend(hw));
    // Start at the next step down so "retune" actually reduces load.
    const plan = await this.startServer(binary, hw, model, modelPath, mmprojPath, Math.min(3, step + 1));
    // The retuned server listens on a different port; keep openclaw.json in sync.
    const patch = buildOpenClawPatch(plan.port, model, plan.ctx);
    await this.opts.onProviderReady?.(patch, plan.port);
    this.setStatus({
      state: 'ready',
      message: `${model.label} retuned (ctx ${plan.ctx}, step ${plan.step})`,
      port: plan.port,
      baseUrl: localBaseUrl(plan.port),
    });
    return this.getStatus();
  }

  private stopChild(): void {
    if (this.child && !this.child.killed) this.child.kill();
    this.child = null;
  }

  stop(): void {
    this.stopChild();
    if (this.status.state === 'ready') {
      this.setStatus({ state: 'idle', message: 'Stopped' });
    }
  }
}

/** Default data directory helper for main-process wiring. */
export function defaultLocalModelDir(userDataDir: string): string {
  return path.join(userDataDir, 'local-model');
}

export function localModelTmpDir(): string {
  return path.join(os.tmpdir(), 'workflow-local-model');
}
