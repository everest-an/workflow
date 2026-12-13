import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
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

function log(o: ManagerOptions, line: string) {
  o.logger?.(line);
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

/** Electron's net stack honours the OS proxy; the plain https module does not. */
function electronNet(): any | null {
  try {
    // Lazy require so unit tests (pure Node) never load Electron.
    const { net: electronNetModule } = require('electron');
    return electronNetModule && typeof electronNetModule.request === 'function' ? electronNetModule : null;
  } catch {
    return null;
  }
}

function openStreamElectron(netModule: any, url: string, rangeStart: number): Promise<FetchResponse> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { 'User-Agent': 'WorkFlow-LocalModel/1.0' };
    if (rangeStart > 0) headers.Range = `bytes=${rangeStart}-`;
    const request = netModule.request({ url, method: 'GET', redirect: 'follow', headers });
    request.on('response', (response: any) => {
      resolve({ statusCode: response.statusCode ?? 0, headers: response.headers ?? {}, body: response });
    });
    request.on('error', reject);
    request.end();
  });
}

async function openStream(url: string, rangeStart = 0): Promise<FetchResponse> {
  const netModule = electronNet();
  if (netModule) {
    try {
      return await openStreamElectron(netModule, url, rangeStart);
    } catch {
      // Fall through to the plain HTTP client.
    }
  }
  const res = await openStreamNode(url, rangeStart);
  return { statusCode: res.statusCode ?? 0, headers: res.headers, body: res };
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
  if (start > 0 && res.statusCode === 200) {
    // Server ignored the Range header → restart from zero.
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

  await new Promise<void>((resolve, reject) => {
    res.body.on('data', (chunk: Buffer) => {
      received += chunk.length;
      onProgress?.(received, total);
    });
    res.body.on('error', reject);
    out.on('error', reject);
    out.on('finish', resolve);
    res.body.pipe(out);
  });

  if (contentLength > 0 && received < total) {
    throw new Error(`incomplete download: ${received}/${total}`);
  }
  renameSync(part, dest);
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
      await downloadFile(assetUrl(bundle.main), archive, (received, total) => {
        this.setStatus({ state: 'downloading', message: 'Downloading llama.cpp runtime', progress: total ? received / total : 0 });
      });
    }
    await extractArchive(archive, targetDir, bundle.archive);

    for (const extra of bundle.extras) {
      const extraArchive = path.join(downloads, extra);
      if (!existsSync(extraArchive)) {
        log(this.opts, `[local-model] downloading runtime extra ${extra}`);
        await downloadFile(assetUrl(extra), extraArchive);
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

  private async ensureModel(spec: LocalModelSpec): Promise<{ modelPath: string; mmprojPath: string | null }> {
    const modelDir = this.dir('models');
    mkdirSync(modelDir, { recursive: true });
    const modelPath = path.join(modelDir, spec.ggufFile);
    if (!existsSync(modelPath)) {
      log(this.opts, `[local-model] downloading weights ${spec.hfRepo}/${spec.ggufFile}`);
      await downloadFile(modelUrl(spec), modelPath, (received, total) => {
        this.setStatus({ state: 'downloading', message: `Downloading ${spec.label}`, progress: total ? received / total : 0 });
      });
    }
    let mmprojPath: string | null = null;
    if (spec.multimodal && spec.mmprojFile) {
      mmprojPath = path.join(modelDir, spec.mmprojFile);
      if (!existsSync(mmprojPath)) {
        await downloadFile(modelUrl(spec, spec.mmprojFile), mmprojPath);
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
      // release its socket after being killed.
      const port = await findFreePort();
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
  async ensure(overrideModelId?: string): Promise<LocalModelStatus> {
    try {
      this.setStatus({ state: 'checking', message: 'Detecting hardware', progress: 0, error: undefined });
      const hw = detectHardware();
      const backend = selectBackend(hw);
      const selection = selectLocalModel(hw);
      let spec =
        (overrideModelId
          ? LOCAL_MODEL_CATALOG.find((m) => m.id === overrideModelId)
          : selection.model) ?? selection.model;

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

      this.setStatus({ state: 'starting', message: `Starting ${spec.label}`, progress: 1 });
      const plan = await this.startServer(binary, hw, spec, modelPath, mmprojPath);

      const patch = buildOpenClawPatch(plan.port, spec, plan.ctx);
      await this.opts.onProviderReady?.(patch, plan.port);

      this.setStatus({
        state: 'ready',
        message: `${spec.label} ready (${plan.ctx} ctx, ${backend})`,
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
