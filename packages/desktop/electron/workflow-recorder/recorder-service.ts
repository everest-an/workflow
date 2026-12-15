import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn, ChildProcess } from 'child_process';
import {
  RecorderArtifacts,
  RecorderEpisode,
  RecorderEvent,
  RecorderSession,
  RecorderStartOptions,
  RecorderStatus,
} from './types';
import { buildArtifacts, parseEvents, segmentEpisodes } from './distiller';
import { distillEpisodeWithDeepSeek } from './ai-distiller';
import { buildSemanticArtifacts } from './semantic-artifacts';

const DEFAULT_BLOCKLIST = [
  '1password',
  'keepass',
  'bitwarden',
  'lastpass',
  'credential',
  'wallet',
  'alipay',
  'wechatpay',
  'paypal',
  '银行',
  '密码',
];

interface RecorderServiceOptions {
  storageRoot: string;
  skillsRoot: string;
  home?: string;
  platform?: NodeJS.Platform;
}

function nowIso(): string {
  return new Date().toISOString();
}

function sessionId(): string {
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const random = Math.random().toString(36).slice(2, 6);
  return `rec-${stamp}-${random}`;
}

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function writeJson(file: string, value: unknown): void {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8');
}

export class WorkflowRecorderService {
  private readonly storageRoot: string;
  private readonly skillsRoot: string;
  private readonly home: string;
  private readonly platform: NodeJS.Platform;
  private child: ChildProcess | null = null;
  private current: RecorderSession | null = null;
  private eventOffset = 0;
  private eventCount = 0;
  private stopping = false;

  constructor(options: RecorderServiceOptions) {
    this.storageRoot = options.storageRoot;
    this.skillsRoot = options.skillsRoot;
    this.home = options.home || os.homedir();
    this.platform = options.platform || process.platform;
    ensureDir(this.sessionsRoot());
  }

  private sessionsRoot(): string {
    return path.join(this.storageRoot, 'sessions');
  }

  private sessionDir(id: string): string {
    return path.join(this.sessionsRoot(), id);
  }

  sessionPath(id: string): string {
    return this.sessionDir(id);
  }

  private eventsFile(id: string): string {
    return path.join(this.sessionDir(id), 'events.jsonl');
  }

  private captureScript(): string | null {
    const candidates = [
      process.resourcesPath
        ? path.join(process.resourcesPath, 'runtime', 'workflow-recorder', 'capture-windows.ps1')
        : '',
      path.join(__dirname, '..', '..', 'resources', 'workflow-recorder', 'capture-windows.ps1'),
      path.join(process.cwd(), 'resources', 'workflow-recorder', 'capture-windows.ps1'),
    ].filter(Boolean);
    return candidates.find((candidate) => {
      try { return fs.existsSync(candidate); } catch { return false; }
    }) || null;
  }

  private async waitForCaptureStart(id: string, timeoutMs: number): Promise<boolean> {
    const file = this.eventsFile(id);
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        if (fs.readFileSync(file, 'utf8').includes('"type":"session-start"')) return true;
      } catch { /* file not created yet */ }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return false;
  }

  private refreshEventCount(): void {
    if (!this.current) return;
    const file = this.eventsFile(this.current.id);
    try {
      const stat = fs.statSync(file);
      if (stat.size <= this.eventOffset) return;
      const fd = fs.openSync(file, 'r');
      const length = stat.size - this.eventOffset;
      const buffer = Buffer.alloc(length);
      fs.readSync(fd, buffer, 0, length, this.eventOffset);
      fs.closeSync(fd);
      const text = buffer.toString('utf8');
      this.eventCount += (text.match(/\n/g) || []).length;
      this.eventOffset = stat.size;
    } catch {
      // File may not exist yet.
    }
  }

  async start(options: RecorderStartOptions = {}): Promise<{ success: boolean; session?: RecorderSession; error?: string }> {
    if (this.current?.status === 'recording') {
      return { success: false, error: 'A recording session is already running.' };
    }
    if (this.platform !== 'win32') {
      return { success: false, error: 'WorkFlow Recorder currently supports Windows. macOS capture adapter is not implemented yet.' };
    }
    const script = this.captureScript();
    if (!script) {
      return { success: false, error: 'Recorder capture script is missing from this build.' };
    }

    const id = sessionId();
    const dir = this.sessionDir(id);
    ensureDir(path.join(dir, 'screenshots'));

    const blocklist = Array.from(new Set([
      ...DEFAULT_BLOCKLIST,
      ...(options.blocklist || []).map((item) => item.trim().toLowerCase()).filter(Boolean),
    ]));
    const blocklistFile = path.join(dir, 'blocklist.txt');
    fs.writeFileSync(blocklistFile, blocklist.join('\r\n'), 'utf8');

    const session: RecorderSession = {
      id,
      name: options.name?.trim() || `Recorder ${new Date().toLocaleString()}`,
      startedAt: nowIso(),
      status: 'recording',
      platform: this.platform,
      eventCount: 0,
      screenshotCount: 0,
      blocklist,
    };
    writeJson(path.join(dir, 'session.json'), session);

    const logFd = fs.openSync(path.join(dir, 'capture.log'), 'a');
    try {
      const child = spawn('powershell.exe', [
        '-NoProfile',
        '-Sta',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        script,
        '-OutFile', this.eventsFile(id),
        '-ScreenshotDir', path.join(dir, 'screenshots'),
        '-StopFile', path.join(dir, 'stop.signal'),
        '-IdleSeconds', '120',
        '-SnapshotSeconds', '5',
        '-BlocklistFile', blocklistFile,
      ], {
        windowsHide: true,
        stdio: ['ignore', logFd, logFd],
      });
      // Parent no longer needs the handle after spawn; the child owns its copy.
      fs.closeSync(logFd);
      this.child = child;
      this.current = session;
      this.eventOffset = 0;
      this.eventCount = 0;
      this.stopping = false;

      child.once('exit', () => {
        if (this.child === child) this.child = null;
        if (this.current?.id === id && this.current.status === 'recording' && !this.stopping) {
          // Capture agent died unexpectedly; close the session so the UI is not stuck.
          void this.stop().catch(() => {});
        }
      });

      // PowerShell Add-Type compiles the UIAutomation helper on first run and
      // can take ~10 s. Wait for its session-start marker so the UI does not
      // tell the user "recording" while no events are being captured yet.
      const ready = await this.waitForCaptureStart(id, 20_000);
      if (!ready) {
        session.status = 'error';
        session.error = 'Capture agent did not start in time.';
        session.endedAt = nowIso();
        writeJson(path.join(dir, 'session.json'), session);
        try { child.kill(); } catch { /* ignore */ }
        this.current = null;
        this.child = null;
        return { success: false, error: session.error };
      }
      session.startedAt = nowIso();
      writeJson(path.join(dir, 'session.json'), session);

      return { success: true, session };
    } catch (err: any) {
      try { fs.closeSync(logFd); } catch { /* ignore */ }
      session.status = 'error';
      session.error = err?.message || String(err);
      session.endedAt = nowIso();
      writeJson(path.join(dir, 'session.json'), session);
      return { success: false, error: session.error };
    }
  }

  async stop(): Promise<{ success: boolean; session?: RecorderSession; error?: string }> {
    if (!this.current || this.current.status !== 'recording') {
      return { success: false, error: 'No active recording session.' };
    }
    this.stopping = true;
    const session = this.current;
    const dir = this.sessionDir(session.id);
    const stopFile = path.join(dir, 'stop.signal');

    try {
      fs.writeFileSync(stopFile, 'stop', 'utf8');
    } catch { /* ignore */ }

    const child = this.child;
    if (child && child.exitCode === null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try { child.kill(); } catch { /* ignore */ }
          resolve();
        }, 6000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }

    this.refreshEventCount();
    session.status = 'stopped';
    session.endedAt = nowIso();
    session.eventCount = this.eventCount;
    try {
      session.screenshotCount = fs.readdirSync(path.join(dir, 'screenshots')).length;
    } catch { session.screenshotCount = 0; }
    writeJson(path.join(dir, 'session.json'), session);
    this.current = null;
    this.child = null;
    this.stopping = false;

    try {
      await this.analyze(session.id);
    } catch (err: any) {
      session.status = 'error';
      session.error = err?.message || String(err);
      writeJson(path.join(dir, 'session.json'), session);
      return { success: false, session, error: session.error };
    }

    return { success: true, session };
  }

  status(): RecorderStatus {
    this.refreshEventCount();
    const session = this.current;
    if (!session) return { recording: false, session: null, elapsedMs: 0, eventCount: 0 };
    const started = Date.parse(session.startedAt);
    return {
      recording: session.status === 'recording',
      session,
      elapsedMs: Number.isFinite(started) ? Math.max(0, Date.now() - started) : 0,
      eventCount: this.eventCount,
    };
  }

  listSessions(): RecorderSession[] {
    const sessions: RecorderSession[] = [];
    try {
      for (const entry of fs.readdirSync(this.sessionsRoot(), { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const file = path.join(this.sessionsRoot(), entry.name, 'session.json');
        const session = readJson<RecorderSession | null>(file, null);
        if (session) sessions.push(session);
      }
    } catch { /* ignore */ }
    return sessions.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  getSession(id: string): { success: boolean; session?: RecorderSession; episodes?: RecorderEpisode[]; error?: string } {
    const dir = this.sessionDir(id);
    const session = readJson<RecorderSession | null>(path.join(dir, 'session.json'), null);
    if (!session) return { success: false, error: 'Session not found.' };
    if (this.current?.id === id && session.status === 'recording') {
      this.refreshEventCount();
      session.eventCount = this.eventCount;
    }
    const episodes = readJson<RecorderEpisode[]>(path.join(dir, 'episodes.json'), []);
    return { success: true, session, episodes };
  }

  analyze(id: string): { success: boolean; session?: RecorderSession; episodes?: RecorderEpisode[]; error?: string } {
    const dir = this.sessionDir(id);
    const session = readJson<RecorderSession | null>(path.join(dir, 'session.json'), null);
    if (!session) return { success: false, error: 'Session not found.' };
    let events: RecorderEvent[] = [];
    try {
      events = parseEvents(fs.readFileSync(this.eventsFile(id), 'utf8'));
    } catch {
      return { success: false, error: 'No events recorded for this session.' };
    }
    const episodes = segmentEpisodes(events);
    writeJson(path.join(dir, 'episodes.json'), episodes);
    session.status = episodes.length > 0 ? 'analyzed' : session.status;
    session.eventCount = events.length;
    writeJson(path.join(dir, 'session.json'), session);
    return { success: true, session, episodes };
  }

  async distill(id: string, episodeId: string, options: { useAI?: boolean } = {}): Promise<{ success: boolean; artifacts?: RecorderArtifacts; error?: string }> {
    const dir = this.sessionDir(id);
    const session = readJson<RecorderSession | null>(path.join(dir, 'session.json'), null);
    if (!session) return { success: false, error: 'Session not found.' };
    const episodes = readJson<RecorderEpisode[]>(path.join(dir, 'episodes.json'), []);
    const episode = episodes.find((item) => item.id === episodeId);
    if (!episode) return { success: false, error: 'Episode not found. Re-analyze the session first.' };
    const artifactDir = path.join(dir, 'distilled', episodeId);
    ensureDir(artifactDir);

    let artifacts: RecorderArtifacts;
    if (options.useAI === false) {
      artifacts = buildArtifacts(session, episode, artifactDir);
    } else {
      const ai = await distillEpisodeWithDeepSeek(this.home, this.storageRoot, session.name, episode);
      if (ai.semantic) {
        artifacts = buildSemanticArtifacts(session, episode, artifactDir, ai.semantic);
        writeJson(path.join(artifactDir, 'semantic.json'), ai.semantic);
      } else {
        artifacts = buildArtifacts(session, episode, artifactDir);
        artifacts.distillNote = ai.skipped
          ? '未配置 DeepSeek Key，已回退到本地规则蒸馏（可在「实时」页填写 DeepSeek Key 后重新生成）'
          : `DeepSeek 蒸馏失败（${ai.error || '未知错误'}），已回退到本地规则蒸馏`;
      }
    }

    fs.writeFileSync(path.join(artifactDir, 'sop.md'), artifacts.sopMarkdown, 'utf8');
    fs.writeFileSync(path.join(artifactDir, 'workflow.json'), JSON.stringify(artifacts.workflow, null, 2), 'utf8');
    fs.writeFileSync(path.join(artifactDir, 'SKILL.md'), artifacts.skillMarkdown, 'utf8');
    return { success: true, artifacts };
  }

  async installSkill(id: string, episodeId: string): Promise<{ success: boolean; path?: string; error?: string }> {
    const result = await this.distill(id, episodeId);
    if (!result.success || !result.artifacts) return { success: false, error: result.error };
    const slug = result.artifacts.skillSlug;
    const targetDir = path.join(this.skillsRoot, slug);
    ensureDir(targetDir);
    fs.writeFileSync(path.join(targetDir, 'SKILL.md'), result.artifacts.skillMarkdown, 'utf8');
    fs.writeFileSync(path.join(targetDir, 'sop.md'), result.artifacts.sopMarkdown, 'utf8');
    fs.writeFileSync(path.join(targetDir, 'workflow.json'), JSON.stringify(result.artifacts.workflow, null, 2), 'utf8');
    return { success: true, path: targetDir };
  }

  deleteSession(id: string): { success: boolean; error?: string } {
    if (this.current?.id === id) {
      return { success: false, error: 'Stop the active recording before deleting it.' };
    }
    try {
      fs.rmSync(this.sessionDir(id), { recursive: true, force: true });
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  }

  async shutdown(): Promise<void> {
    if (this.current?.status === 'recording') {
      try { await this.stop(); } catch { /* ignore */ }
    }
  }
}
