import fs from 'fs';
import os from 'os';
import path from 'path';
import { RecorderEpisode, RecorderStep, RecorderTarget } from './types';

export interface SemanticStep {
  action: 'click' | 'type' | 'key' | 'scroll' | 'wait' | 'verify' | 'branch';
  description: string;
  app?: string;
  window?: string;
  target?: RecorderTarget | null;
  value?: string | null;
  humanApproval?: boolean;
  waitMs?: number;
  verifyText?: string | null;
}

export interface SemanticDistillation {
  title: string;
  goal: string;
  preconditions: string[];
  steps: SemanticStep[];
  decisions: Array<{ question: string; branches: string[] }>;
  exceptions: string[];
  acceptance: string[];
  automation: {
    preferred: 'playwright' | 'uia' | 'api' | 'human';
    risk: 'low' | 'medium' | 'high';
    variables: string[];
  };
  humanReplacement: {
    score: number;
    canAutomate: string[];
    needsHuman: string[];
    reason: string;
  };
}

const SYSTEM_PROMPT = `你是 WorkFlow 的流程蒸馏专家。根据一段真实录制的操作步骤，把它整理成可复用的标准流程和自动化评估。严格输出 JSON，不要 Markdown 或多余文字。

输出 JSON 结构：
{
  "title": "简洁流程名，例如：电商客服：订单退款处理",
  "goal": "这个流程要达成的业务目标",
  "preconditions": ["执行前需要满足的条件"],
  "steps": [
    {
      "action": "click|type|key|scroll|wait|verify|branch",
      "description": "具体动作，口语化但准确",
      "app": "应用名",
      "window": "窗口标题",
      "target": {"role": "Button", "name": "查询订单", "automationId": "search-order"} 或 null,
      "value": null,
      "humanApproval": false
    }
  ],
  "decisions": [{"question": "判断点", "branches": ["分支1", "分支2"]}],
  "exceptions": ["可能出现的异常及处理"],
  "acceptance": ["验收标准，可核对的产出"],
  "automation": {"preferred": "playwright|uia|api|human", "risk": "low|medium|high", "variables": ["需要运行时提供的变量名"]},
  "humanReplacement": {
    "score": 0,
    "canAutomate": ["可以自动化的部分"],
    "needsHuman": ["必须由人判断或承担的部分"],
    "reason": "评分理由，必须保守"
  }
}

要求：
- 合并重复或无意义的步骤（重复查询、窗口切换噪声），保留关键业务动作，顺序不变。
- target 必须来自原始步骤，不要编造 name/automationId/role；无法确定时填 null。
- type 步骤的 value 填 \"{{变量名}}\" 形式（变量名必须在 automation.variables 中，例如 \"{{退款备注}}\"），不要把真实填写值写进 JSON；在步骤描述里写清填什么。
- verify 步骤把要核对的界面文字放进 \"verifyText\"，优先从原始步骤/窗口标题里能找到的文字，不要编造。
- wait 步骤可用 \"waitMs\" 给出等待毫秒数（最多 10000）。
- 退款、付款、删除、发送、提交等高风险步骤 humanApproval=true，automation.risk 至少 medium。
- humanReplacement.score 必须保守：规则稳定、低风险、控件明确才给 80 分以上；需要判断、沟通、多系统异常时给 50 分以下。
- 用中文填写描述。不要输出 JSON 之外的任何内容。`;

function resolveApiKey(home: string, storageRoot: string): string {
  const fromFile = (file: string, getter: (json: any) => unknown): string => {
    try {
      return String(getter(JSON.parse(fs.readFileSync(file, 'utf8'))) || '').trim();
    } catch {
      return '';
    }
  };
  const candidates: string[] = [];
  candidates.push(String(process.env.DEEPSEEK_API_KEY || '').trim());
  candidates.push(fromFile(path.join(home, '.openclaw', 'openclaw.json'), (json) => json?.models?.providers?.deepseek?.apiKey));
  candidates.push(fromFile(path.join(os.homedir(), '.local', 'share', 'opencode', 'auth.json'), (json) => json?.deepseek?.key));
  candidates.push(fromFile(path.join(path.dirname(storageRoot), 'workflow-live', 'settings.json'), (json) => json?.deepseekApiKey));
  candidates.push(fromFile(path.join(storageRoot, 'settings.json'), (json) => json?.deepseekApiKey));
  return candidates.find((item) => item.length > 0) || '';
}

function compactSteps(steps: RecorderStep[]): Array<Record<string, unknown>> {
  return steps.slice(0, 60).map((step) => ({
    index: step.index,
    action: step.action,
    description: step.description,
    app: step.app || '',
    window: step.window || '',
    target: step.target
      ? {
          role: step.target.role || '',
          name: step.target.name || '',
          automationId: step.target.automationId || '',
        }
      : null,
  }));
}

function extractJson(text: string): any | null {
  const trimmed = String(text || '').trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try { return JSON.parse(candidate.slice(start, end + 1)); } catch { return null; }
    }
    return null;
  }
}

function normalizeTarget(input: any, originalSteps: RecorderStep[]): RecorderTarget | null {
  if (!input || typeof input !== 'object') return null;
  const role = String(input.role || '').trim();
  const name = String(input.name || '').trim();
  const automationId = String(input.automationId || '').trim();
  if (!role && !name && !automationId) return null;
  // Guard against hallucinated targets: keep only if it matches something recorded.
  const matches = originalSteps.some((step) => {
    const t = step.target;
    if (!t) return false;
    if (automationId && t.automationId === automationId) return true;
    if (name && t.name === name) return true;
    return false;
  });
  if (!matches) return null;
  return { role: role || undefined, name: name || undefined, automationId: automationId || undefined };
}

function normalizeSemantic(raw: any, episode: RecorderEpisode): SemanticDistillation | null {
  if (!raw || typeof raw !== 'object') return null;
  const stepsRaw = Array.isArray(raw.steps) ? raw.steps : [];
  const variables: string[] = Array.isArray(raw?.automation?.variables)
    ? raw.automation.variables.map((x: unknown) => String(x).trim()).filter(Boolean).slice(0, 12)
    : [];
  const steps: SemanticStep[] = stepsRaw.slice(0, 40).map((item: any) => {
    const action = ['click', 'type', 'key', 'scroll', 'wait', 'verify', 'branch'].includes(item?.action) ? item.action : 'click';
    const description = String(item?.description || '').trim() || '执行操作';
    const target = normalizeTarget(item?.target, episode.steps);
    let value = item?.value != null ? String(item.value) : null;
    if (action === 'type' && (!value || !value.trim())) {
      const matched = variables.find((variable) => target?.name && (target.name.includes(variable) || variable.includes(target.name)))
        || variables.find((variable) => description.includes(variable));
      value = matched ? `{{${matched}}}` : null;
    }
    if (action === 'verify') {
      const quoted = description.match(/[「“"]([^」”"]{2,40})[」”"]/);
      const verifyText = String(item?.verifyText || quoted?.[1] || '').trim() || null;
      return {
        action,
        description,
        app: String(item?.app || '').trim() || undefined,
        window: String(item?.window || '').trim() || undefined,
        target,
        value,
        humanApproval: item?.humanApproval === true,
        verifyText,
      };
    }
    return {
      action,
      description,
      app: String(item?.app || '').trim() || undefined,
      window: String(item?.window || '').trim() || undefined,
      target,
      value,
      humanApproval: item?.humanApproval === true,
      waitMs: action === 'wait' ? Math.max(0, Math.min(10000, Number(item?.waitMs) || 800)) : undefined,
    };
  }).filter((item: SemanticStep) => item.description);

  if (steps.length === 0) return null;
  const scoreRaw = Number(raw?.humanReplacement?.score);
  const score = Number.isFinite(scoreRaw) ? Math.max(0, Math.min(100, Math.round(scoreRaw))) : 30;
  const preferred = ['playwright', 'uia', 'api', 'human'].includes(raw?.automation?.preferred)
    ? raw.automation.preferred
    : 'human';
  const risk = ['low', 'medium', 'high'].includes(raw?.automation?.risk) ? raw.automation.risk : 'medium';

  return {
    title: String(raw.title || '').trim() || episode.title,
    goal: String(raw.goal || '').trim() || '按录制步骤完成该流程',
    preconditions: Array.isArray(raw.preconditions) ? raw.preconditions.map((x: unknown) => String(x)).filter(Boolean).slice(0, 8) : [],
    steps,
    decisions: Array.isArray(raw.decisions)
      ? raw.decisions.slice(0, 8).map((d: any) => ({
          question: String(d?.question || '').trim(),
          branches: Array.isArray(d?.branches) ? d.branches.map((b: unknown) => String(b)).filter(Boolean).slice(0, 6) : [],
        })).filter((d: any) => d.question)
      : [],
    exceptions: Array.isArray(raw.exceptions) ? raw.exceptions.map((x: unknown) => String(x)).filter(Boolean).slice(0, 8) : [],
    acceptance: Array.isArray(raw.acceptance) ? raw.acceptance.map((x: unknown) => String(x)).filter(Boolean).slice(0, 8) : [],
    automation: {
      preferred,
      risk,
      variables,
    },
    humanReplacement: {
      score,
      canAutomate: Array.isArray(raw?.humanReplacement?.canAutomate)
        ? raw.humanReplacement.canAutomate.map((x: unknown) => String(x)).filter(Boolean).slice(0, 8)
        : [],
      needsHuman: Array.isArray(raw?.humanReplacement?.needsHuman)
        ? raw.humanReplacement.needsHuman.map((x: unknown) => String(x)).filter(Boolean).slice(0, 8)
        : [],
      reason: String(raw?.humanReplacement?.reason || '').trim(),
    },
  };
}

export async function distillEpisodeWithDeepSeek(
  home: string,
  storageRoot: string,
  sessionName: string,
  episode: RecorderEpisode,
): Promise<{ semantic: SemanticDistillation | null; error?: string; skipped?: boolean }> {
  const apiKey = resolveApiKey(home, storageRoot);
  if (!apiKey) return { semantic: null, skipped: true, error: 'no DeepSeek API key' };

  const input = {
    session: sessionName,
    episode: {
      title: episode.title,
      template: episode.templateName || '',
      apps: episode.apps,
      durationMs: episode.durationMs,
      steps: compactSteps(episode.steps),
    },
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 50_000);
  try {
    const request = async (withJsonFormat: boolean) => {
      const body: Record<string, unknown> = {
        model: 'deepseek-flash',
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: JSON.stringify(input) },
        ],
        temperature: 0.2,
        max_tokens: 1800,
        stream: false,
        thinking: { type: 'disabled' },
      };
      if (withJsonFormat) body.response_format = { type: 'json_object' };
      return fetch('https://api.deepseek.com/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    };

    let res = await request(true);
    if (res.status === 400) {
      const text = await res.text();
      if (/response_format|json_object|thinking/i.test(text)) {
        res = await request(false);
      } else {
        return { semantic: null, error: `DeepSeek HTTP 400: ${text.slice(0, 200)}` };
      }
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return { semantic: null, error: `DeepSeek HTTP ${res.status}: ${text.slice(0, 200)}` };
    }
    const json: any = await res.json();
    const content = json?.choices?.[0]?.message?.content || '';
    const parsed = extractJson(content);
    const semantic = normalizeSemantic(parsed, episode);
    if (!semantic) return { semantic: null, error: 'DeepSeek returned invalid JSON' };
    return { semantic };
  } catch (err: any) {
    const aborted = err?.name === 'AbortError';
    return { semantic: null, error: aborted ? 'DeepSeek 蒸馏超时' : (err?.message || String(err)) };
  } finally {
    clearTimeout(timer);
  }
}
