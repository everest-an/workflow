import fs from 'fs';
import path from 'path';
import { spawn, ChildProcess } from 'child_process';
import { RecorderWorkflow, RecorderWorkflowStep } from './types';

export type ReplayMode = 'dry-run' | 'run';
export type ReplayStepStatus = 'pass' | 'fail' | 'skipped' | 'awaiting_approval';
export type ReplayStatus = 'success' | 'failed' | 'awaiting_approval' | 'stopped' | 'error';

export interface ReplayStepResult {
  index: number;
  action: string;
  description: string;
  status: ReplayStepStatus;
  detail: string;
  selector?: string;
  durationMs?: number;
  humanApproval?: boolean;
}

export interface ReplayReport {
  mode: ReplayMode;
  status: ReplayStatus;
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  readyPercent: number;
  awaitingIndex: number | null;
  awaitingDescription: string | null;
  steps: ReplayStepResult[];
  engine: 'uia';
  platform: string;
  error?: string;
  updatedAt: string;
}

export interface ReplayOptions {
  mode: ReplayMode;
  variables?: Record<string, string>;
  approvals?: number[];
}

interface ReplayState {
  episodeId: string;
  dir: string;
  workflow: RecorderWorkflow;
  planSteps: ReplayStepResult[];
  variables: Record<string, string>;
  approved: Set<number>;
  results: Map<number, ReplayStepResult>;
  status: ReplayStatus;
  awaitingIndex: number | null;
  child: ChildProcess | null;
  stopFile: string;
  stopRequested: boolean;
  error?: string;
}

const PASSWORD_GUARD_ERROR = 'Refused: password fields are never filled automatically';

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

/** Translate the executor's English diagnostics into UI-friendly Chinese. */
export function localizeReplayDetail(detail: string): string {
  if (!detail) return '';
  let text = detail.trim();
  text = text.replace(/^Human approval required before this step$/i, '高风险步骤，需要人工确认后执行');
  text = text.replace(/^Decision required:\s*/i, '需要人工判断：');
  text = text.replace(/^Target not found$/i, '未找到目标控件');
  text = text.replace(/^Target is disabled$/i, '目标控件不可用（已禁用）');
  text = text.replace(/^Target has no clickable bounds$/i, '目标控件没有可点击区域（可能不在可见范围内）');
  text = text.replace(/^Target has no clickable bounds for typing$/i, '目标输入框没有可操作区域');
  text = text.replace(/^Refused: password fields are never filled automatically$/i, '已拒绝：不自动填写密码框');
  text = text.replace(/^Missing input value or variable:\s*(.*)$/i, '缺少填写内容或变量：$1');
  text = text.replace(/^Dry-run: would press\s+(.*)$/i, '影子检查：将按键 $1');
  text = text.replace(/^Dry-run: will verify text:\s*(.*)$/i, '影子检查：运行时将核对界面文字「$1」');
  text = text.replace(/^Dry-run: would scroll up$/i, '影子检查：将向上滚动');
  text = text.replace(/^Dry-run: would scroll down$/i, '影子检查：将向下滚动');
  text = text.replace(/^Scrolled up$/i, '已向上滚动');
  text = text.replace(/^Scrolled down$/i, '已向下滚动');
  text = text.replace(/^Dry-run: would wait\s+(.*)$/i, '影子检查：将等待 $1');
  text = text.replace(/^Dry-run,?\s*no click\)?$/i, '影子检查，不点击');
  text = text.replace(/^Located\s+(.*?)\s*\(dry-run, no click\)$/i, '已定位 $1（影子检查，不点击）');
  text = text.replace(/^Located\s+(.*?)\s*\(dry-run, would type (\d+) chars\)$/i, '已定位 $1（影子检查，将填写 $2 字）');
  text = text.replace(/^Clicked\s+(.*?)\s+at\s+(-?\d+),(-?\d+)$/i, '已点击 $1（$2,$3）');
  text = text.replace(/^Filled\s+(.*?)\s+with\s+(\d+)\s+chars$/i, '已填写 $1（$2 字）');
  text = text.replace(/^Pressed\s+(.*)$/i, '已按键 $1');
  text = text.replace(/^Waited\s+(\d+)ms$/i, '已等待 $1 毫秒');
  text = text.replace(/^Unknown key:\s*(.*)$/i, '无法识别的按键：$1');
  text = text.replace(/^Key failed:\s*(.*)$/i, '按键失败：$1');
  text = text.replace(/^Typing failed:\s*(.*)$/i, '填写失败：$1');
  text = text.replace(/^Decision requires a human:\s*/i, '需要人工判断：');
  text = text.replace(/^Stopped by user$/i, '已手动停止');
  text = text.replace(/^Window context step \(no action needed\)$/i, '窗口上下文步骤（无需操作）');
  text = text.replace(/^No verification text available$/i, '没有可核对的文字');
  text = text.replace(/^Verification text not found:\s*(.*)$/i, '未在界面找到核对文字：$1');
  text = text.replace(/^Found verification text:\s*(.*)$/i, '已核对界面文字：$1');
  text = text.replace(/^Verification target not found$/i, '未找到核对目标');
  text = text.replace(/^Verified\s+(.*)$/i, '已核对 $1');
  text = text.replace(/^Unsupported action:\s*(.*)$/i, '不支持的步骤类型：$1');
  return text;
}

export class WorkflowReplayService {
  private readonly sessionDir: (id: string) => string;
  private readonly platform: NodeJS.Platform;
  private readonly states = new Map<string, ReplayState>();

  constructor(options: { sessionDir: (id: string) => string; platform?: NodeJS.Platform }) {
    this.sessionDir = options.sessionDir;
    this.platform = options.platform || process.platform;
  }

  private key(id: string, episodeId: string): string {
    return `${id}::${episodeId}`;
  }

  private scriptPath(): string | null {
    const candidates = [
      process.resourcesPath
        ? path.join(process.resourcesPath, 'runtime', 'workflow-recorder', 'replay-windows.ps1')
        : '',
      path.join(__dirname, '..', '..', 'resources', 'workflow-recorder', 'replay-windows.ps1'),
      path.join(process.cwd(), 'resources', 'workflow-recorder', 'replay-windows.ps1'),
    ].filter(Boolean);
    return candidates.find((candidate) => {
      try { return fs.existsSync(candidate); } catch { return false; }
    }) || null;
  }

  private workflowPath(id: string, episodeId: string): { dir: string; file: string } {
    const dir = path.join(this.sessionDir(id), 'distilled', episodeId);
    return { dir, file: path.join(dir, 'workflow.json') };
  }

  private buildPlanSteps(workflow: RecorderWorkflow): ReplayStepResult[] {
    const steps = Array.isArray(workflow.steps) ? workflow.steps : [];
    const plan: ReplayStepResult[] = [];
    let index = 0;
    for (const step of steps) {
      if (!step || step.action === 'window') continue;
      plan.push({
        index: index++,
        action: step.action === 'text' ? 'type' : step.action,
        description: step.description || '',
        status: 'skipped',
        detail: '',
        humanApproval: step.humanApproval === true,
      });
    }
    return plan;
  }

  private buildPlanPayload(state: ReplayState, mode: ReplayMode, modeSteps: RecorderWorkflowStep[], fromIndex: number) {
    const actionable = modeSteps.filter((step) => step && step.action !== 'window');
    return {
      mode,
      fromIndex,
      approvedSteps: Array.from(state.approved),
      variables: state.variables,
      steps: actionable.map((step, index) => {
        const target = step.target && typeof step.target === 'object' ? step.target : null;
        return {
          index,
          action: step.action === 'text' ? 'type' : step.action,
          description: step.description || '',
          app: step.app || '',
          window: step.window || '',
          target: target
            ? {
                role: target.role || '',
                name: target.name || '',
                automationId: target.automationId || '',
                isPassword: target.isPassword === true,
              }
            : null,
          value: step.value ?? null,
          key: step.key || '',
          modifiers: Array.isArray(step.modifiers) ? step.modifiers : [],
          button: (step as any).button === 'right' ? 'right' : 'left',
          humanApproval: step.humanApproval === true,
          waitMs: typeof step.waitMs === 'number' ? step.waitMs : 800,
          verifyText: step.verifyText || '',
        };
      }),
    };
  }

  private aggregate(state: ReplayState, mode: ReplayMode): ReplayReport {
    const steps = state.planSteps.map((plan) => {
      const result = state.results.get(plan.index);
      return result || { ...plan, status: 'skipped' as ReplayStepStatus, detail: '尚未执行' };
    }).map((step) => ({ ...step, detail: localizeReplayDetail(step.detail || '') }));

    const failed = steps.filter((step) => step.status === 'fail').length;
    const passed = steps.filter((step) => step.status === 'pass').length;
    const skipped = steps.filter((step) => step.status === 'skipped').length;
    const total = steps.length;

    let status: ReplayStatus;
    if (state.status === 'error') status = 'error';
    else if (state.awaitingIndex != null) status = 'awaiting_approval';
    else if (state.stopRequested) status = 'stopped';
    else if (failed > 0) status = 'failed';
    else status = state.status === 'success' ? 'success' : state.status;

    const awaitingStep = state.awaitingIndex != null ? steps.find((step) => step.index === state.awaitingIndex) : null;
    const denominator = Math.max(1, total);
    return {
      mode,
      status,
      total,
      passed,
      failed,
      skipped,
      readyPercent: Math.round((passed / denominator) * 100),
      awaitingIndex: state.awaitingIndex,
      awaitingDescription: awaitingStep ? awaitingStep.description : null,
      steps,
      engine: 'uia',
      platform: this.platform,
      error: state.error,
      updatedAt: new Date().toISOString(),
    };
  }

  private saveReport(state: ReplayState, mode: ReplayMode): ReplayReport {
    const report = this.aggregate(state, mode);
    try {
      ensureDir(state.dir);
      fs.writeFileSync(path.join(state.dir, 'replay-report.json'), JSON.stringify(report, null, 2), 'utf8');
    } catch {
      // Report persistence is best-effort.
    }
    return report;
  }

  getReport(id: string, episodeId: string): { success: boolean; report?: ReplayReport; error?: string } {
    const key = this.key(id, episodeId);
    const state = this.states.get(key);
    if (state) {
      const mode = state.status === 'awaiting_approval' ? 'run' : 'dry-run';
      return { success: true, report: this.aggregate(state, mode) };
    }
    const { file } = this.workflowPath(id, episodeId);
    const reportFile = path.join(path.dirname(file), 'replay-report.json');
    try {
      if (!fs.existsSync(reportFile)) return { success: false, error: '还没有回放记录' };
      const report = JSON.parse(fs.readFileSync(reportFile, 'utf8')) as ReplayReport;
      return { success: true, report };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  }

  private async executeChunk(state: ReplayState, mode: ReplayMode, fromIndex: number): Promise<void> {
    const planFile = path.join(state.dir, 'replay-plan.json');
    const resultFile = path.join(state.dir, 'replay-result.json');
    try { fs.rmSync(resultFile, { force: true }); } catch { /* ignore */ }
    const payload = this.buildPlanPayload(state, mode, state.workflow.steps, fromIndex);
    fs.writeFileSync(planFile, JSON.stringify(payload, null, 2), 'utf8');
    try { fs.rmSync(state.stopFile, { force: true }); } catch { /* ignore */ }

    const script = this.scriptPath();
    if (!script) throw new Error('Replay executor script is missing from this build.');

    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-Sta',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      script,
      '-PlanFile',
      planFile,
      '-ResultFile',
      resultFile,
      '-StopFile',
      state.stopFile,
    ];

    await new Promise<void>((resolve, reject) => {
      const child = spawn('powershell.exe', args, { windowsHide: true, stdio: 'ignore' });
      state.child = child;
      const timer = setTimeout(() => {
        try { child.kill(); } catch { /* ignore */ }
      }, 180_000);
      child.on('error', (err) => {
        clearTimeout(timer);
        state.child = null;
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        state.child = null;
        if (code !== 0 && !fs.existsSync(resultFile)) {
          reject(new Error(`Replay executor exited with code ${code}`));
          return;
        }
        resolve();
      });
    });

    if (!fs.existsSync(resultFile)) {
      throw new Error('回放执行器没有返回结果（可能需要 .NET Framework 4.8 或 UIAutomation）');
    }
    const raw: any = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
    const incoming: any[] = Array.isArray(raw?.steps) ? raw.steps : [];
    for (const item of incoming) {
      const index = Number(item?.index);
      if (!Number.isFinite(index)) continue;
      const plan = state.planSteps.find((step) => step.index === index);
      state.results.set(index, {
        index,
        action: String(item?.action || plan?.action || ''),
        description: String(item?.description || plan?.description || ''),
        status: ['pass', 'fail', 'skipped', 'awaiting_approval'].includes(item?.status) ? item.status : 'fail',
        detail: String(item?.detail || ''),
        selector: item?.selector ? String(item.selector) : undefined,
        durationMs: Number.isFinite(Number(item?.durationMs)) ? Number(item.durationMs) : undefined,
        humanApproval: plan?.humanApproval,
      });
    }

    const awaiting = Number(raw?.awaitingIndex);
    if (raw?.status === 'awaiting_approval' && Number.isFinite(awaiting) && awaiting >= 0) {
      state.awaitingIndex = awaiting;
      state.status = 'awaiting_approval';
      return;
    }
    state.awaitingIndex = null;
    if (raw?.status === 'stopped' || state.stopRequested) {
      state.status = 'stopped';
    } else if (raw?.status === 'failed') {
      state.status = 'failed';
    } else {
      state.status = 'success';
    }
  }

  async start(id: string, episodeId: string, options: ReplayOptions): Promise<{ success: boolean; report?: ReplayReport; error?: string }> {
    if (this.platform !== 'win32') {
      return { success: false, error: '回放执行目前仅支持 Windows（UIA）；macOS 适配器尚未实现。' };
    }
    const mode: ReplayMode = options?.mode === 'run' ? 'run' : 'dry-run';
    const key = this.key(id, episodeId);
    const existing = this.states.get(key);
    if (existing?.child) {
      return { success: false, error: '该流程正在回放，请先停止或等待完成。' };
    }
    const { dir, file } = this.workflowPath(id, episodeId);
    if (!fs.existsSync(file)) {
      return { success: false, error: '请先生成 SOP / 流程 JSON，再进行影子检查或回放。' };
    }
    const workflow = readJson<RecorderWorkflow | null>(file, null);
    if (!workflow || !Array.isArray(workflow.steps) || workflow.steps.length === 0) {
      return { success: false, error: '流程 JSON 没有可回放的步骤。' };
    }
    const planSteps = this.buildPlanSteps(workflow);
    if (planSteps.length === 0) {
      return { success: false, error: '流程中没有可执行的动作步骤。' };
    }

    const stopFile = path.join(dir, 'replay-stop.flag');
    try { fs.rmSync(stopFile, { force: true }); } catch { /* ignore */ }

    const variables: Record<string, string> = {};
    if (options?.variables && typeof options.variables === 'object') {
      for (const [name, value] of Object.entries(options.variables)) {
        variables[String(name)] = String(value ?? '');
      }
    }

    const state: ReplayState = {
      episodeId,
      dir,
      workflow,
      planSteps,
      variables,
      approved: new Set<number>((options?.approvals || []).map((item) => Number(item)).filter((item) => Number.isFinite(item))),
      results: new Map(),
      status: 'success',
      awaitingIndex: null,
      child: null,
      stopFile,
      stopRequested: false,
    };
    this.states.set(key, state);

    try {
      await this.executeChunk(state, mode, 0);
      const report = this.saveReport(state, mode);
      if (report.status === 'success' || report.status === 'failed' || report.status === 'stopped') {
        this.states.delete(key);
      }
      return { success: true, report };
    } catch (err: any) {
      state.status = 'error';
      state.error = err?.message || String(err);
      const report = this.saveReport(state, mode);
      this.states.delete(key);
      return { success: false, report, error: state.error };
    }
  }

  async approve(id: string, episodeId: string, variablesInput?: Record<string, string>): Promise<{ success: boolean; report?: ReplayReport; error?: string }> {
    const key = this.key(id, episodeId);
    let state = this.states.get(key);
    const incomingVariables: Record<string, string> = {};
    if (variablesInput && typeof variablesInput === 'object') {
      for (const [name, value] of Object.entries(variablesInput)) incomingVariables[String(name)] = String(value ?? '');
    }

    if (!state) {
      // The app may have been restarted while a replay was paused for approval.
      // Rebuild the paused session from workflow.json + replay-report.json so the
      // "批准并继续" button keeps working instead of failing with "没有待确认的步骤".
      const { dir, file } = this.workflowPath(id, episodeId);
      const reportFile = path.join(dir, 'replay-report.json');
      const saved = readJson<ReplayReport | null>(reportFile, null);
      if (!saved || saved.mode !== 'run' || saved.status !== 'awaiting_approval' || saved.awaitingIndex == null) {
        return { success: false, error: '没有待确认的回放步骤。' };
      }
      if (!fs.existsSync(file)) return { success: false, error: '流程 JSON 已不存在，无法继续回放。' };
      const workflow = readJson<RecorderWorkflow | null>(file, null);
      if (!workflow) return { success: false, error: '流程 JSON 无法读取，无法继续回放。' };
      const planSteps = this.buildPlanSteps(workflow);
      const results = new Map<number, ReplayStepResult>();
      for (const item of saved.steps || []) {
        const index = Number(item?.index);
        if (Number.isFinite(index)) results.set(index, { ...item, index });
      }
      const approved = new Set<number>();
      for (let i = 0; i < saved.awaitingIndex; i++) approved.add(i);
      state = {
        episodeId,
        dir,
        workflow,
        planSteps,
        variables: { ...incomingVariables },
        approved,
        results,
        status: 'success',
        awaitingIndex: saved.awaitingIndex,
        child: null,
        stopFile: path.join(dir, 'replay-stop.flag'),
        stopRequested: false,
      };
      this.states.set(key, state);
    } else if (state.child) {
      return { success: false, error: '回放仍在执行，请稍候。' };
    }

    if (state.awaitingIndex == null) return { success: false, error: '当前没有需要确认的步骤。' };
    // Merge any variables the user filled in the UI before approving.
    for (const [name, value] of Object.entries(incomingVariables)) {
      if (!state.variables[name] || !state.variables[name].length) state.variables[name] = value;
    }
    const index = state.awaitingIndex;
    state.approved.add(index);
    state.awaitingIndex = null;
    state.status = 'success';
    try {
      await this.executeChunk(state, 'run', index);
      const report = this.saveReport(state, 'run');
      if (report.status !== 'awaiting_approval') this.states.delete(key);
      return { success: true, report };
    } catch (err: any) {
      state.status = 'error';
      state.error = err?.message || String(err);
      const report = this.saveReport(state, 'run');
      this.states.delete(key);
      return { success: false, report, error: state.error };
    }
  }

  stop(id: string, episodeId: string): { success: boolean; error?: string } {
    const key = this.key(id, episodeId);
    const state = this.states.get(key);
    if (!state) return { success: false, error: '当前没有正在运行的回放。' };
    state.stopRequested = true;
    try { fs.writeFileSync(state.stopFile, '', 'utf8'); } catch { /* ignore */ }
    return { success: true };
  }

  async shutdown(): Promise<void> {
    for (const state of this.states.values()) {
      state.stopRequested = true;
      try { fs.writeFileSync(state.stopFile, '', 'utf8'); } catch { /* ignore */ }
      try { state.child?.kill(); } catch { /* ignore */ }
    }
    this.states.clear();
  }
}
