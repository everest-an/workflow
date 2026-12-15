import {
  RecorderArtifacts,
  RecorderEpisode,
  RecorderEvent,
  RecorderSession,
  RecorderStep,
  RecorderTarget,
  RecorderWorkflow,
  RecorderWorkflowStep,
} from './types';
import { findTemplate, WORKFLOW_TEMPLATES, WorkflowTemplate } from './template-library';

const IDLE_GAP_MS = 120_000;
const WINDOW_SPLIT_GAP_MS = 30_000;
const MIN_ACTIONS_PER_EPISODE = 1;
const MAX_STEPS_PER_EPISODE = 80;

export function parseEvents(jsonl: string): RecorderEvent[] {
  const events: RecorderEvent[] = [];
  for (const line of jsonl.split(/\r?\n/)) {
    const text = line.trim();
    if (!text) continue;
    try {
      const parsed = JSON.parse(text) as RecorderEvent;
      if (parsed && typeof parsed.type === 'string' && typeof parsed.time === 'number') {
        events.push(parsed);
      }
    } catch {
      // Ignore a partially written last line while recording.
    }
  }
  return events;
}

function isAction(event: RecorderEvent): boolean {
  return event.type === 'click' || event.type === 'key' || event.type === 'text-input' || event.type === 'scroll';
}

function eventWindow(event: RecorderEvent): string | undefined {
  return event.title || event.window;
}

function targetLabel(target?: RecorderTarget): string {
  if (!target) return '';
  return (target.name || target.automationId || target.role || '').trim();
}

function templateScore(template: WorkflowTemplate, text: string, apps: string[]): number {
  if (template.id === 'generic') return 0;
  let score = 0;
  const lower = text.toLowerCase();
  for (const keyword of template.keywords) {
    const normalized = keyword.toLowerCase();
    if (/^[a-z0-9]+$/.test(normalized)) {
      // Short Latin keywords (HR, IT, CRM) must be whole words; otherwise
      // "HR" matches "chrome" and every browser episode becomes HR onboarding.
      const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escaped}\\b`, 'i').test(text)) score += 2;
    } else if (lower.includes(normalized)) {
      score += 2;
    }
  }
  if (template.apps && apps.some((app) => template.apps!.some((candidate) => app.toLowerCase().includes(candidate)))) {
    score += 1;
  }
  return score;
}

function matchTemplate(text: string, apps: string[]): { template: WorkflowTemplate; score: number } {
  let best = findTemplate('generic');
  let bestScore = 0;
  for (const template of WORKFLOW_TEMPLATES) {
    const score = templateScore(template, text, apps);
    if (score > bestScore) {
      best = template;
      bestScore = score;
    }
  }
  return { template: best, score: bestScore };
}

function buildSteps(events: RecorderEvent[]): RecorderStep[] {
  const steps: RecorderStep[] = [];
  let lastWindow = '';
  let lastClickKey = '';
  let lastClickTime = 0;

  for (const event of events) {
    if (!isAction(event) && event.type !== 'window') continue;

    if (event.type === 'window') {
      const title = eventWindow(event);
      if (!title && !event.process) continue;
      const label = `${event.process || ''} ${title || ''}`.trim();
      if (label === lastWindow) continue;
      lastWindow = label;
      steps.push({
        index: steps.length + 1,
        ts: event.ts,
        action: 'window',
        description: `切换到 ${event.process || '应用'}${title ? `：${title}` : ''}`,
        app: event.process,
        window: title,
      });
      continue;
    }

    if (event.type === 'click') {
      const label = targetLabel(event.target) || (event.button === 'right' ? '右键菜单' : '页面元素');
      const clickKey = `${label}|${event.process || ''}|${eventWindow(event) || ''}`;
      if (clickKey === lastClickKey && event.time - lastClickTime < 1500) {
        // Double click / repeated click on the same control: keep one step.
        lastClickTime = event.time;
        continue;
      }
      lastClickKey = clickKey;
      lastClickTime = event.time;
      steps.push({
        index: steps.length + 1,
        ts: event.ts,
        action: 'click',
        description: `点击「${label}」${event.target?.role ? `（${event.target.role}）` : ''}`,
        app: event.process,
        window: eventWindow(event),
        target: event.target,
        screenshot: event.screenshot,
      });
      continue;
    }

    if (event.type === 'key') {
      const modifiers = (event.modifiers || []).join('+');
      const key = event.key || '';
      steps.push({
        index: steps.length + 1,
        ts: event.ts,
        action: 'key',
        description: `按下 ${modifiers ? `${modifiers}+` : ''}${key}`,
        app: event.process,
        window: eventWindow(event),
        target: event.target,
      });
      continue;
    }

    if (event.type === 'text-input') {
      const label = targetLabel(event.target) || '输入框';
      steps.push({
        index: steps.length + 1,
        ts: event.ts,
        action: 'text',
        description: `在「${label}」输入内容（已脱敏）`,
        app: event.process,
        window: eventWindow(event),
        target: event.target,
        value: null,
      });
      continue;
    }

    if (event.type === 'scroll') {
      steps.push({
        index: steps.length + 1,
        ts: event.ts,
        action: 'scroll',
        description: `滚动页面（${event.direction || 'down'}）`,
        app: event.process,
        window: eventWindow(event),
      });
    }
  }

  return steps.slice(0, MAX_STEPS_PER_EPISODE);
}

function finalizeEpisode(id: string, events: RecorderEvent[]): RecorderEpisode | null {
  const steps = buildSteps(events);
  if (steps.length < MIN_ACTIONS_PER_EPISODE) return null;

  const first = events[0];
  const last = events[events.length - 1];
  const apps = Array.from(new Set(events.map((event) => event.process).filter(Boolean) as string[]));
  const windows = events.map((event) => eventWindow(event)).filter(Boolean) as string[];
  const targetNames = events.map((event) => targetLabel(event.target)).filter(Boolean);
  const text = [...windows, ...targetNames, ...apps].join(' ').toLowerCase();
  const { template, score } = matchTemplate(text, apps);

  const clickSteps = steps.filter((step) => step.action === 'click');
  const selectorRatio = clickSteps.length === 0
    ? 0
    : clickSteps.filter((step) => step.target?.automationId).length / clickSteps.length;
  const confidence = Math.min(0.95, 0.35
    + (template.id !== 'generic' ? 0.25 : 0)
    + selectorRatio * 0.2
    + Math.min(steps.length / 8, 1) * 0.2);

  const fallbackTitle = windows[0]?.trim() || apps[0] || '未命名流程';
  const title = template.id === 'generic' ? fallbackTitle.slice(0, 80) : template.name;

  return {
    id,
    title,
    startTs: first.ts,
    endTs: last.ts,
    durationMs: Math.max(0, last.time - first.time),
    app: apps[0],
    window: windows[0],
    steps,
    templateId: template.id,
    templateName: template.name,
    confidence: Math.round(confidence * 100) / 100,
    apps,
  };
}

export function segmentEpisodes(events: RecorderEvent[]): RecorderEpisode[] {
  const relevant = events.filter((event) => isAction(event) || event.type === 'window' || event.type === 'idle');
  const episodes: RecorderEpisode[] = [];
  let current: RecorderEvent[] = [];
  let currentStart = 0;
  let lastEventTime = 0;
  let currentApp = '';
  let currentWindow = '';
  let actionCount = 0;

  const flush = () => {
    if (current.length === 0) return;
    const episode = finalizeEpisode(`ep-${episodes.length + 1}-${currentStart}`, current);
    if (episode) episodes.push(episode);
    current = [];
    actionCount = 0;
    currentApp = '';
    currentWindow = '';
  };

  for (const event of relevant) {
    if (event.type === 'idle') {
      flush();
      lastEventTime = event.time;
      continue;
    }

    const gap = lastEventTime ? event.time - lastEventTime : 0;
    if (current.length > 0 && gap > IDLE_GAP_MS) flush();

    if (event.type === 'window') {
      const app = event.process || '';
      const title = eventWindow(event) || '';
      const changed = (app && currentApp && app !== currentApp)
        || (title && currentWindow && title !== currentWindow);
      if (current.length > 0 && changed && gap > WINDOW_SPLIT_GAP_MS && actionCount >= 3) {
        flush();
      }
      if (app) currentApp = app;
      if (title) currentWindow = title;
      current.push(event);
    } else {
      if (current.length === 0) currentStart = event.time;
      if (event.process) currentApp = event.process;
      const title = eventWindow(event);
      if (title) currentWindow = title;
      current.push(event);
      actionCount += 1;
    }
    lastEventTime = event.time;
  }
  flush();

  // Drop empty/one-window-only episodes and sort by time.
  return episodes
    .filter((episode) => episode.steps.some((step) => step.action !== 'window'))
    .sort((a, b) => a.startTs.localeCompare(b.startTs));
}

function formatDate(ts: string): string {
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return ts;
  }
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0 ? `${minutes} 分 ${seconds} 秒` : `${seconds} 秒`;
}

function stepLine(step: RecorderStep): string {
  const context = [step.app, step.window].filter(Boolean).join(' / ');
  return `${step.index}. ${step.description}${context ? `  \n   _${context}_` : ''}`;
}

export function slugify(value: string): string {
  const ascii = value
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return ascii || 'recorded-workflow';
}

export function buildArtifacts(
  session: RecorderSession,
  episode: RecorderEpisode,
  artifactDir: string,
): RecorderArtifacts {
  const template = findTemplate(episode.templateId);
  const apps = episode.apps.length > 0 ? episode.apps.join('、') : '未识别';
  const stepLines = episode.steps.map(stepLine).join('\n');
  const judgmentPoints = template.judgmentPoints.map((point) => `- ${point}`).join('\n');
  const sopMarkdown = `# ${episode.title}

> 由 WorkFlow Recorder 于 ${formatDate(session.startedAt)} 录制，时长 ${formatDuration(episode.durationMs)}，置信度 ${Math.round(episode.confidence * 100)}%。

## 适用场景

${template.description}

## 使用系统

${apps}

## 操作步骤

${stepLines}

## 判断点

${judgmentPoints}

## 验收标准

${template.acceptance}

## 隐私说明

- 密码框、支付/银行类窗口默认不采集。
- 文本输入只记录“发生了输入”，不保存原文。
- 截图仅用于步骤定位，可在时间线中删除。
`;

  const workflowSteps: RecorderWorkflowStep[] = episode.steps
    .filter((step) => step.action !== 'window')
    .map((step) => {
      if (step.action === 'click') {
        return {
          action: 'click',
          app: step.app,
          window: step.window,
          target: step.target,
        };
      }
      if (step.action === 'key') {
        return {
          action: 'key',
          app: step.app,
          window: step.window,
          target: step.target,
          key: step.description.replace(/^按下\s*/, ''),
        };
      }
      if (step.action === 'text') {
        return {
          action: 'text',
          app: step.app,
          window: step.window,
          target: step.target,
          value: null,
        };
      }
      return {
        action: 'scroll',
        app: step.app,
        window: step.window,
      };
    });

  const workflow: RecorderWorkflow = {
    version: 1,
    name: episode.title,
    templateId: template.id,
    source: {
      sessionId: session.id,
      episodeId: episode.id,
      recordedAt: session.startedAt,
      confidence: episode.confidence,
    },
    steps: workflowSteps,
    guardrails: {
      humanApproval: true,
      redactPasswords: true,
      stopOnUnknownWindow: true,
    },
  };

  const skillSlug = `rec-${template.id}-${slugify(episode.id).slice(-8)}`;
  const skillMarkdown = `---
name: ${skillSlug}
description: "${episode.title}（WorkFlow Recorder 录制蒸馏；置信度 ${Math.round(episode.confidence * 100)}%）"
metadata:
  recorder:
    session: ${session.id}
    episode: ${episode.id}
    template: ${template.id}
    confidence: ${episode.confidence}
    platform: ${session.platform}
---

# ${episode.title}

## 何时使用

${template.description}

## 输入

- 录制来源：${session.name}（${formatDate(session.startedAt)}）
- 使用系统：${apps}
- 需要人工确认：是

## 步骤

${stepLines}

## 判断点

${judgmentPoints}

## 验收标准

${template.acceptance}

## 安全边界

- 默认 **人工确认后执行**；不要直接跑真实退款/付款/删除操作。
- 密码框、支付、银行类窗口不自动操作。
- 遇到未录制的窗口或控件时停止，并请求人工接管。
- 所有执行记录写入 WorkFlow 日志，可回放、可撤销。

## 推荐实现

- 自动化方式：${template.automation}
- 风险等级：${template.risk}
- 原始流程 JSON：见同目录 \`workflow.json\`。
`;

  return {
    sessionId: session.id,
    episodeId: episode.id,
    title: episode.title,
    sopMarkdown,
    workflow,
    skillMarkdown,
    skillSlug,
    artifactDir,
    distillEngine: 'rules',
    distillNote: '本地规则蒸馏（未使用 AI）',
  };
}
