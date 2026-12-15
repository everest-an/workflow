import { RecorderArtifacts, RecorderEpisode, RecorderSession, RecorderWorkflow, RecorderWorkflowStep } from './types';
import { slugify } from './distiller';
import { findTemplate } from './template-library';
import type { SemanticDistillation } from './ai-distiller';

function formatDate(ts: string): string {
  try { return new Date(ts).toLocaleString(); } catch { return ts; }
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0 ? `${minutes} 分 ${seconds} 秒` : `${seconds} 秒`;
}

function bulletList(items: string[], fallback = '- 无'): string {
  const list = items.map((item) => `- ${item}`).join('\n');
  return list || fallback;
}

export function buildSemanticArtifacts(
  session: RecorderSession,
  episode: RecorderEpisode,
  artifactDir: string,
  semantic: SemanticDistillation,
): RecorderArtifacts {
  const template = findTemplate(episode.templateId);
  const title = semantic.title || episode.title;
  const apps = Array.from(new Set([
    ...episode.apps,
    ...semantic.steps.map((step) => step.app || '').filter(Boolean),
  ]));
  const appsText = apps.length > 0 ? apps.join('、') : '未识别';
  const score = semantic.humanReplacement.score;

  const stepLines = semantic.steps.map((step, idx) => {
    const context = [step.app, step.window].filter(Boolean).join(' / ');
    const approval = step.humanApproval ? '  \n   ⚠ 需人工确认' : '';
    return `${idx + 1}. ${step.description}${context ? `  \n   _${context}_` : ''}${approval}`;
  }).join('\n');

  const decisionLines = semantic.decisions.length > 0
    ? semantic.decisions.map((decision) => `- **${decision.question}**\n${decision.branches.map((branch) => `  - ${branch}`).join('\n')}`).join('\n')
    : '- 无明确判断点（按录制步骤顺序执行）';

  const sopMarkdown = `# ${title}

> 由 WorkFlow Recorder 于 ${formatDate(session.startedAt)} 录制，DeepSeek Flash 语义蒸馏；时长 ${formatDuration(episode.durationMs)}，替代人评估 ${score}/100。

## 目标

${semantic.goal}

## 前置条件

${bulletList(semantic.preconditions)}

## 使用系统

${appsText}

## 操作步骤

${stepLines}

## 判断点

${decisionLines}

## 异常处理

${bulletList(semantic.exceptions)}

## 验收标准

${bulletList(semantic.acceptance)}

## 替代人评估

- **评分：${score}/100** — ${semantic.humanReplacement.reason || '基于规则稳定性、风险与控件明确度评估'}
- 可自动化：${semantic.humanReplacement.canAutomate.join('；') || '待评估'}
- 需要人判断：${semantic.humanReplacement.needsHuman.join('；') || '无'}
- 推荐自动化方式：${semantic.automation.preferred}
- 风险等级：${semantic.automation.risk}
- 运行时变量：${semantic.automation.variables.join('、') || '无'}

## 隐私说明

- 密码框、支付/银行类窗口默认不采集。
- 文本输入只记录“发生过输入”，不保存原文；运行时变量由执行人填写。
- 截图仅用于步骤定位，可在时间线中删除。
`;

  const workflowSteps: RecorderWorkflowStep[] = semantic.steps.map((step) => {
    const base: RecorderWorkflowStep = {
      action: step.action === 'type' ? 'type' : step.action,
      description: step.description,
      app: step.app,
      window: step.window,
      target: step.target || undefined,
      value: step.value ?? null,
      humanApproval: step.humanApproval === true,
      waitMs: step.waitMs,
      verifyText: step.verifyText ?? null,
    };
    if (step.action === 'key') {
      base.key = step.description.replace(/^按下\s*/, '').trim();
    }
    return base;
  });

  const workflow: RecorderWorkflow = {
    version: 1,
    name: title,
    templateId: template.id,
    goal: semantic.goal,
    preconditions: semantic.preconditions,
    source: {
      sessionId: session.id,
      episodeId: episode.id,
      recordedAt: session.startedAt,
      confidence: episode.confidence,
    },
    steps: workflowSteps,
    decisions: semantic.decisions,
    exceptions: semantic.exceptions,
    acceptance: semantic.acceptance,
    automation: semantic.automation,
    humanReplacement: semantic.humanReplacement,
    distillEngine: 'deepseek-flash',
    guardrails: {
      humanApproval: true,
      redactPasswords: true,
      stopOnUnknownWindow: true,
    },
  };

  const skillSlug = `rec-${template.id}-${slugify(episode.id).slice(-8)}`;
  const skillMarkdown = `---
name: ${skillSlug}
description: "${title}（WorkFlow Recorder + DeepSeek Flash 蒸馏；替代人 ${score}/100）"
metadata:
  recorder:
    session: ${session.id}
    episode: ${episode.id}
    template: ${template.id}
    distill_engine: deepseek-flash
    human_replacement_score: ${score}
    confidence: ${episode.confidence}
    platform: ${session.platform}
---

# ${title}

## 何时使用

${semantic.goal}

## 输入变量

${bulletList(semantic.automation.variables)}

## 前置条件

${bulletList(semantic.preconditions)}

## 步骤

${stepLines}

## 判断点

${decisionLines}

## 异常处理

${bulletList(semantic.exceptions)}

## 验收标准

${bulletList(semantic.acceptance)}

## 替代人评估

- 评分：**${score}/100**
- 理由：${semantic.humanReplacement.reason || '需结合真实回放验证'}
- 可自动化：${semantic.humanReplacement.canAutomate.join('；') || '待评估'}
- 必须由人处理：${semantic.humanReplacement.needsHuman.join('；') || '无'}
- 推荐实现：${semantic.automation.preferred}；风险：${semantic.automation.risk}

## 安全边界

- 高风险步骤（humanApproval=true）必须人工确认后再执行。
- 密码框、支付、银行类窗口不自动操作。
- 遇到未录制的窗口或控件时停止，并请求人工接管。
- 所有执行记录写入 WorkFlow 日志，可回放、可撤销。

## 来源

- Session: ${session.id}
- Episode: ${episode.id}
- 原始流程 JSON：见同目录 \`workflow.json\`。
`;

  return {
    sessionId: session.id,
    episodeId: episode.id,
    title,
    sopMarkdown,
    workflow,
    skillMarkdown,
    skillSlug,
    artifactDir,
    distillEngine: 'deepseek-flash',
    distillNote: 'DeepSeek Flash 语义蒸馏',
    humanReplacementScore: score,
    goal: semantic.goal,
    canAutomate: semantic.humanReplacement.canAutomate,
    needsHuman: semantic.humanReplacement.needsHuman,
    automation: semantic.automation,
  };
}
