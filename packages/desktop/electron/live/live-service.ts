import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile, ChildProcess } from 'child_process';

export interface LiveControl {
  role: string;
  name: string;
  automationId: string;
  value: string;
  enabled: boolean;
  bounds: number[] | null;
}

export interface LiveScreenContext {
  process: string;
  title: string;
  hwnd: number;
  controls: LiveControl[];
  error?: string;
}

export interface LiveHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface LiveAskInput {
  question: string;
  history?: LiveHistoryMessage[];
}

export interface LiveAskResult {
  success: boolean;
  reply?: string;
  speechText?: string;
  model?: string;
  latencyMs?: number;
  context?: { process: string; title: string; controlCount: number };
  usage?: unknown;
  code?: string;
  error?: string;
}

interface LiveServiceOptions {
  home: string;
  storageRoot: string;
}

const DEEPSEEK_BASE_URL = 'https://api.deepseek.com';
const DEEPSEEK_MODEL = 'deepseek-flash';
const MAX_QUESTION_CHARS = 2000;

const SYSTEM_PROMPT = [
  '你是 WorkFlow Live 的屏幕助手，运行在用户的 Windows 电脑上，处于“只读建议”模式。',
  '你能看到的只有“当前前台窗口 + 可访问控件树”（不是截图），你没有任何点击、输入、打开应用的能力。',
  '回答规则：',
  '1. 像同事当面说话一样：口语、自然、克制、直接。不要客服腔，不要播音腔，不要夸张情绪，不要每句都说“好的”“没问题”“很高兴为您服务”。',
  '2. 用用户提问的语言回答；默认中文。适合语音朗读：通常 1-2 句、30-70 字，除非用户要求详细说明。不要用列表、Markdown、表格或代码块，用短句和自然停顿。',
  '3. 只基于给出的窗口标题和控件名称/值回答。不要编造不存在的按钮或字段；信息不足时直接说明需要用户补充什么（例如让用户说出界面上的按钮或字段名），不要要求截图。',
  '4. 用户问“下一步点哪里/怎么操作”时，直接说 1-3 个动作建议，例如“先点查询订单，把订单号填进去，再看结果”。',
  '5. 涉及付款、删除、发送消息、提交退款等高风险操作时，提醒用户先确认；不要声称你已经执行了操作。',
  '6. 不索要密码、不读取密码框内容。',
].join('\n');

export const LIVE_VOICES = [
  { id: 'Cherry', name: '芊悦', description: '自然亲切女声（默认）' },
  { id: 'Serena', name: '苏瑶', description: '温柔女声' },
  { id: 'Ethan', name: '晨煦', description: '温暖男声' },
  { id: 'Moon', name: '月白', description: '清爽男声' },
  { id: 'Maia', name: '四月', description: '知性女声' },
  { id: 'Kai', name: '凯', description: '舒缓男声' },
  { id: 'Andre', name: '安德雷', description: '沉稳磁性男声' },
];

export const DEFAULT_LIVE_VOICE = 'Cherry';

function nowMs(): number {
  return Date.now();
}

function trimText(value: unknown, max: number): string {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length <= max ? text : text.slice(0, max);
}

function cleanSpeechText(reply: string): string {
  return reply
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[#*_`>~|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export class LiveService {
  private readonly home: string;
  private readonly storageRoot: string;
  private listenChild: ChildProcess | null = null;

  constructor(options: LiveServiceOptions) {
    this.home = options.home;
    this.storageRoot = options.storageRoot;
  }

  private helperPath(name: string): string | null {
    const candidates = [
      process.resourcesPath ? path.join(process.resourcesPath, 'runtime', 'live', name) : '',
      path.join(__dirname, '..', '..', 'resources', 'live', name),
      path.join(process.cwd(), 'resources', 'live', name),
    ].filter(Boolean);
    return candidates.find((candidate) => {
      try { return fs.existsSync(candidate); } catch { return false; }
    }) || null;
  }

  private settingsPath(): string {
    return path.join(this.storageRoot, 'settings.json');
  }

  private resolveApiKey(): { key: string; source: string } {
    const fromFile = (file: string, getter: (json: any) => unknown): string => {
      try {
        const json = JSON.parse(fs.readFileSync(file, 'utf8'));
        return String(getter(json) || '').trim();
      } catch {
        return '';
      }
    };

    const saved = fromFile(this.settingsPath(), (json) => json?.deepseekApiKey);
    if (saved) return { key: saved, source: 'settings' };

    const envKey = String(process.env.DEEPSEEK_API_KEY || '').trim();
    if (envKey) return { key: envKey, source: 'env' };

    const openclawKey = fromFile(
      path.join(this.home, '.openclaw', 'openclaw.json'),
      (json) => json?.models?.providers?.deepseek?.apiKey,
    );
    if (openclawKey) return { key: openclawKey, source: 'openclaw' };

    const opencodeKey = fromFile(
      path.join(os.homedir(), '.local', 'share', 'opencode', 'auth.json'),
      (json) => json?.deepseek?.key,
    );
    if (opencodeKey) return { key: opencodeKey, source: 'opencode' };

    return { key: '', source: 'none' };
  }

  private resolveTtsKey(): string {
    const saved = (() => {
      try {
        const json = JSON.parse(fs.readFileSync(this.settingsPath(), 'utf8'));
        return String(json?.dashscopeApiKey || '').trim();
      } catch { return ''; }
    })();
    if (saved) return saved;
    const envKey = String(process.env.DASHSCOPE_API_KEY || '').trim();
    if (envKey) return envKey;
    try {
      const cfg = JSON.parse(fs.readFileSync(path.join(this.home, '.openclaw', 'openclaw.json'), 'utf8'));
      return String(cfg?.models?.providers?.qwen?.apiKey || '').trim();
    } catch {
      return '';
    }
  }

  setApiKey(key: string): { success: boolean; error?: string } {
    const value = String(key || '').trim();
    if (!value) return { success: false, error: 'API Key 不能为空' };
    try {
      fs.mkdirSync(this.storageRoot, { recursive: true });
      let existing: Record<string, unknown> = {};
      try { existing = JSON.parse(fs.readFileSync(this.settingsPath(), 'utf8')) || {}; } catch { /* ignore */ }
      fs.writeFileSync(this.settingsPath(), JSON.stringify({ ...existing, deepseekApiKey: value }, null, 2), 'utf8');
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  }

  status(): { model: string; hasKey: boolean; keySource: string; ttsReady: boolean; voices: typeof LIVE_VOICES; defaultVoice: string } {
    const { key, source } = this.resolveApiKey();
    return {
      model: DEEPSEEK_MODEL,
      hasKey: !!key,
      keySource: source,
      ttsReady: !!this.resolveTtsKey(),
      voices: LIVE_VOICES,
      defaultVoice: DEFAULT_LIVE_VOICE,
    };
  }

  getContext(): Promise<{ success: boolean; context?: LiveScreenContext; latencyMs?: number; error?: string }> {
    const script = this.helperPath('screen-context.ps1');
    if (!script) return Promise.resolve({ success: false, error: 'screen-context helper is missing' });
    const started = nowMs();
    return new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-Sta', '-ExecutionPolicy', 'Bypass', '-File', script, '-MaxControls', '140', '-MaxDepth', '6', '-BudgetMs', '4500'],
        { windowsHide: true, timeout: 15_000, maxBuffer: 2 * 1024 * 1024, encoding: 'utf8' },
        (error, stdout) => {
          if (error) {
            resolve({ success: false, error: error.message, latencyMs: nowMs() - started });
            return;
          }
          try {
            const parsed = JSON.parse(String(stdout || '').trim().split(/\r?\n/).filter(Boolean).pop() || '{}');
            const controls: LiveControl[] = Array.isArray(parsed.controls)
              ? parsed.controls.map((item: any) => ({
                  role: String(item?.role || ''),
                  name: String(item?.name || ''),
                  automationId: String(item?.automationId || ''),
                  value: String(item?.value || ''),
                  enabled: item?.enabled !== false,
                  bounds: Array.isArray(item?.bounds) ? item.bounds.slice(0, 4).map(Number) : null,
                }))
              : [];
            resolve({
              success: true,
              latencyMs: nowMs() - started,
              context: {
                process: String(parsed.process || ''),
                title: String(parsed.title || ''),
                hwnd: Number(parsed.hwnd || 0),
                controls,
                error: String(parsed.error || ''),
              },
            });
          } catch (parseError: any) {
            resolve({ success: false, error: 'cannot parse screen context: ' + (parseError?.message || parseError), latencyMs: nowMs() - started });
          }
        },
      );
    });
  }

  private formatContext(context: LiveScreenContext): string {
    const lines: string[] = [];
    lines.push(`前台应用：${context.process || '未知'}`);
    lines.push(`窗口标题：${context.title || '未知'}`);
    const controls = context.controls
      .filter((control) => control.role !== 'Window' && (control.name || control.value || control.automationId))
      .slice(0, 90);
    if (controls.length === 0) {
      lines.push('可访问控件：此应用没有暴露可用的控件树，只能看到窗口标题。');
      return lines.join('\n');
    }
    lines.push(`可访问控件（${controls.length} 个）：`);
    for (const control of controls) {
      const parts = [control.role || 'Control'];
      if (control.name) parts.push(control.name);
      if (control.automationId) parts.push(`id=${control.automationId}`);
      if (control.value) parts.push(`value=${control.value}`);
      if (control.enabled === false) parts.push('disabled');
      if (control.bounds && control.bounds.length === 4) {
        parts.push(`@${control.bounds[0]},${control.bounds[1]} ${control.bounds[2]}x${control.bounds[3]}`);
      }
      lines.push('- ' + parts.join(' | '));
    }
    return lines.join('\n');
  }

  private async callDeepSeek(
    apiKey: string,
    messages: Array<{ role: string; content: string }>,
  ): Promise<{ ok: boolean; status: number; json?: any; text?: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45_000);
    try {
      const request = async (withThinking: boolean) => {
        const body: Record<string, unknown> = {
          model: DEEPSEEK_MODEL,
          messages,
          temperature: 0.3,
          max_tokens: 700,
          stream: false,
        };
        if (withThinking) body.thinking = { type: 'disabled' };
        return fetch(`${DEEPSEEK_BASE_URL}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      };

      let response = await request(true);
      if (response.status === 400) {
        const firstText = await response.text();
        if (/thinking/i.test(firstText)) {
          response = await request(false);
        } else {
          return { ok: false, status: 400, text: firstText };
        }
      }
      const text = await response.text();
      if (!response.ok) return { ok: false, status: response.status, text };
      try {
        return { ok: true, status: response.status, json: JSON.parse(text) };
      } catch {
        return { ok: false, status: response.status, text };
      }
    } finally {
      clearTimeout(timer);
    }
  }

  async ask(input: LiveAskInput): Promise<LiveAskResult> {
    const question = trimText(input?.question, MAX_QUESTION_CHARS + 1);
    if (!question) return { success: false, error: '请输入问题' };
    if (question.length > MAX_QUESTION_CHARS) {
      return { success: false, error: `问题太长，请控制在 ${MAX_QUESTION_CHARS} 字以内` };
    }

    const { key } = this.resolveApiKey();
    if (!key) {
      return {
        success: false,
        code: 'NO_API_KEY',
        error: '未配置 DeepSeek API Key。请在下方填入 DeepSeek API Key，或设置 DEEPSEEK_API_KEY 环境变量。',
      };
    }

    const started = nowMs();
    const contextResult = await this.getContext();
    const context: LiveScreenContext = contextResult.success && contextResult.context
      ? contextResult.context
      : { process: '', title: '', hwnd: 0, controls: [] };
    const contextText = this.formatContext(context);

    const messages: Array<{ role: string; content: string }> = [
      { role: 'system', content: SYSTEM_PROMPT },
    ];
    const history = Array.isArray(input.history) ? input.history.slice(-10) : [];
    for (const item of history) {
      if (!item || (item.role !== 'user' && item.role !== 'assistant')) continue;
      const content = trimText(item.content, 2000);
      if (content) messages.push({ role: item.role, content });
    }
    messages.push({
      role: 'user',
      content: `[当前屏幕上下文]\n${contextText}\n\n[用户问题]\n${question}`,
    });

    try {
      let result = await this.callDeepSeek(key, messages);
      if (!result.ok && result.status === 400 && /unknown|invalid|unrecognized/i.test(result.text || '') && /thinking|reasoning/i.test(result.text || '')) {
        result = await this.callDeepSeek(key, messages);
      }
      if (!result.ok) {
        const detail = trimText(result.text, 300);
        const message = result.status === 401
          ? 'DeepSeek API Key 无效或已过期'
          : result.status === 402
            ? 'DeepSeek 账户余额不足'
            : result.status === 429
              ? 'DeepSeek 请求过于频繁，请稍后再试'
              : `DeepSeek 请求失败（HTTP ${result.status}）${detail ? ': ' + detail : ''}`;
        return { success: false, error: message };
      }

      const reply = trimText(result.json?.choices?.[0]?.message?.content, 4000);
      if (!reply) return { success: false, error: 'DeepSeek 返回了空回复' };
      return {
        success: true,
        reply,
        speechText: cleanSpeechText(reply),
        model: DEEPSEEK_MODEL,
        latencyMs: nowMs() - started,
        context: {
          process: context.process,
          title: context.title,
          controlCount: context.controls.length,
        },
        usage: result.json?.usage,
      };
    } catch (err: any) {
      const aborted = err?.name === 'AbortError';
      return { success: false, error: aborted ? 'DeepSeek 请求超时（45 秒）' : (err?.message || String(err)) };
    }
  }

  listen(culture: string): Promise<{ success: boolean; text?: string; confidence?: number; culture?: string; error?: string }> {
    const script = this.helperPath('listen-once.ps1');
    if (!script) return Promise.resolve({ success: false, error: 'listen helper is missing' });
    const normalized = languageToCulture(culture);
    return new Promise((resolve) => {
      const child = execFile(
        'powershell.exe',
        ['-NoProfile', '-Sta', '-ExecutionPolicy', 'Bypass', '-File', script, '-Culture', normalized, '-TimeoutSeconds', '8'],
        { windowsHide: true, timeout: 20_000, maxBuffer: 1024 * 1024, encoding: 'utf8' },
        (error, stdout, stderr) => {
          if (this.listenChild === child) this.listenChild = null;
          if (error) {
            resolve({ success: false, error: error.message, culture: normalized });
            return;
          }
          try {
            const parsed = JSON.parse(String(stdout || '').trim().split(/\r?\n/).filter(Boolean).pop() || '{}');
            if (parsed.error) {
              const errText = String(parsed.error);
              const message = errText === 'no-speech'
                ? '没有听清，请再说一次'
                : errText.startsWith('microphone-unavailable')
                  ? '麦克风不可用，请检查系统麦克风权限'
                  : errText;
              resolve({ success: false, error: message, culture: normalized });
              return;
            }
            resolve({
              success: true,
              text: String(parsed.text || ''),
              confidence: Number(parsed.confidence || 0),
              culture: String(parsed.culture || normalized),
            });
          } catch (parseError: any) {
            resolve({ success: false, error: '无法解析语音识别结果: ' + (parseError?.message || parseError) + (stderr ? ' ' + trimText(stderr, 120) : ''), culture: normalized });
          }
        },
      );
      this.listenChild = child;
    });
  }

  stopSpeak(): { success: boolean } {
    // Audio is played in the renderer via HTMLAudioElement; the renderer stops it directly.
    return { success: true };
  }

  private async synthesizeChunk(apiKey: string, text: string, voice: string, languageType: 'Chinese' | 'English'): Promise<{ ok: boolean; base64?: string; error?: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 40_000);
    try {
      const res = await fetch('https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: 'qwen3-tts-flash',
          input: { text, voice, language_type: languageType },
        }),
        signal: controller.signal,
      });
      const json: any = await res.json().catch(() => null);
      if (!res.ok || !json || json.code) {
        return { ok: false, error: String(json?.message || `TTS HTTP ${res.status}`) };
      }
      const url = json?.output?.audio?.url;
      if (!url) return { ok: false, error: 'TTS response missing audio url' };
      const audioRes = await fetch(url, { signal: controller.signal });
      if (!audioRes.ok) return { ok: false, error: `TTS audio download HTTP ${audioRes.status}` };
      const buffer = Buffer.from(await audioRes.arrayBuffer());
      return { ok: true, base64: buffer.toString('base64') };
    } catch (err: any) {
      return { ok: false, error: err?.name === 'AbortError' ? '语音合成超时' : (err?.message || String(err)) };
    } finally {
      clearTimeout(timer);
    }
  }

  async speak(text: string, voice: string, culture: string): Promise<{ success: boolean; chunks?: string[]; format?: string; voice?: string; error?: string }> {
    const content = cleanSpeechText(String(text || ''));
    if (!content) return { success: true, chunks: [], format: 'wav' };
    const apiKey = this.resolveTtsKey();
    if (!apiKey) {
      return { success: false, error: '未配置 DashScope API Key，无法使用神经语音' };
    }
    const selectedVoice = LIVE_VOICES.some((item) => item.id === voice) ? voice : DEFAULT_LIVE_VOICE;
    const languageType: 'Chinese' | 'English' = languageToCulture(culture).startsWith('en') ? 'English' : 'Chinese';

    // qwen3-tts-flash accepts up to 600 chars; split long replies at sentence boundaries.
    const sentences = content.match(/[^。！？!?；;\n]+[。！？!?；;]?/g) || [content];
    const parts: string[] = [];
    let current = '';
    for (const sentence of sentences) {
      if ((current + sentence).length > 350 && current) {
        parts.push(current);
        current = sentence;
      } else {
        current += sentence;
      }
    }
    if (current.trim()) parts.push(current.trim());

    const chunks: string[] = [];
    for (const part of parts) {
      const result = await this.synthesizeChunk(apiKey, part, selectedVoice, languageType);
      if (!result.ok || !result.base64) {
        return { success: false, error: result.error || '语音合成失败' };
      }
      chunks.push(result.base64);
    }
    return { success: true, chunks, format: 'wav', voice: selectedVoice };
  }

  shutdown(): void {
    if (this.listenChild && this.listenChild.exitCode === null) {
      try { this.listenChild.kill(); } catch { /* ignore */ }
    }
    this.listenChild = null;
  }
}

function languageToCulture(value: string): string {
  const v = String(value || '').toLowerCase();
  if (v.startsWith('en')) return 'en-GB';
  return 'zh-CN';
}
