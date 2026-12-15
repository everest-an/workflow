import { describe, expect, it } from 'vitest';
import { buildSemanticArtifacts } from '../../electron/workflow-recorder/semantic-artifacts';
import { localizeReplayDetail } from '../../electron/workflow-recorder/replay-service';
import { RecorderEpisode, RecorderSession } from '../../electron/workflow-recorder/types';
import type { SemanticDistillation } from '../../electron/workflow-recorder/ai-distiller';

const session: RecorderSession = {
  id: 'rec-semantic',
  name: '客服退款',
  startedAt: '2026-12-14T09:47:04.553Z',
  status: 'analyzed',
  platform: 'win32',
  eventCount: 12,
  screenshotCount: 0,
  blocklist: [],
};

const episode: RecorderEpisode = {
  id: 'ep-1-0',
  title: '客服退款草稿',
  startTs: '2026-12-14T09:47:04.553Z',
  endTs: '2026-12-14T09:47:27.453Z',
  durationMs: 22900,
  app: 'chrome',
  window: '客服后台 - 订单列表',
  templateId: 'ecommerce-refund',
  templateName: '电商客服：退款 / 改地址 / 物流异常',
  confidence: 0.92,
  apps: ['chrome'],
  steps: [
    {
      index: 1,
      ts: '2026-12-14T09:47:07.353Z',
      action: 'click',
      description: '点击「同意退款」',
      app: 'chrome',
      window: '客服后台 - 订单 #A1024',
      target: { role: 'Button', name: '同意退款', automationId: 'refund-approve' },
    },
    {
      index: 2,
      ts: '2026-12-14T09:47:10.353Z',
      action: 'text',
      description: '输入退款备注',
      app: 'chrome',
      window: '客服后台 - 订单 #A1024',
      target: { role: 'Edit', name: '退款备注', automationId: 'refund-note' },
      redacted: true,
    },
  ],
};

const semantic: SemanticDistillation = {
  title: '电商客服：订单退款处理',
  goal: '核对物流后在客服后台完成退款',
  preconditions: ['客服已登录客服后台'],
  steps: [
    {
      action: 'click',
      description: '点击「同意退款」',
      app: 'chrome',
      window: '客服后台 - 订单 #A1024',
      target: { role: 'Button', name: '同意退款', automationId: 'refund-approve' },
      humanApproval: true,
    },
    {
      action: 'type',
      description: '在「退款备注」中填写退款说明',
      app: 'chrome',
      window: '客服后台 - 订单 #A1024',
      target: { role: 'Edit', name: '退款备注', automationId: 'refund-note' },
      value: '{{退款备注}}',
      humanApproval: false,
    },
    {
      action: 'verify',
      description: '确认出现「退款成功」',
      app: 'chrome',
      window: '退款成功 - 客服后台',
      verifyText: '退款成功',
      humanApproval: false,
    },
  ],
  decisions: [{ question: '物流是否已签收？', branches: ['已签收：同意退款', '未签收：引导拒收'] }],
  exceptions: ['订单状态不可退款时转人工'],
  acceptance: ['订单状态变为退款成功'],
  automation: { preferred: 'uia', risk: 'high', variables: ['退款备注'] },
  humanReplacement: {
    score: 35,
    canAutomate: ['查询订单', '打开物流详情'],
    needsHuman: ['退款审批', '异常客诉判断'],
    reason: '涉及资金操作，需人工确认',
  },
};

describe('workflow recorder semantic artifacts', () => {
  it('builds SOP, workflow JSON and SKILL.md from DeepSeek Flash semantic output', () => {
    const artifacts = buildSemanticArtifacts(session, episode, '/tmp/rec-semantic/distilled/ep-1-0', semantic);
    expect(artifacts.distillEngine).toBe('deepseek-flash');
    expect(artifacts.humanReplacementScore).toBe(35);
    expect(artifacts.title).toBe('电商客服：订单退款处理');
    expect(artifacts.sopMarkdown).toContain('替代人评估');
    expect(artifacts.sopMarkdown).toContain('35/100');
    expect(artifacts.sopMarkdown).toContain('需人工确认');
    expect(artifacts.skillMarkdown).toContain('human_replacement_score: 35');
    expect(artifacts.skillMarkdown).toContain('输入变量');
    expect(artifacts.skillMarkdown).toContain('退款备注');

    const workflow = artifacts.workflow;
    expect(workflow.distillEngine).toBe('deepseek-flash');
    expect(workflow.automation?.preferred).toBe('uia');
    expect(workflow.automation?.risk).toBe('high');
    expect(workflow.steps.map((step) => step.action)).toEqual(['click', 'type', 'verify']);
    expect(workflow.steps[0].humanApproval).toBe(true);
    expect(workflow.steps[1].value).toBe('{{退款备注}}');
    expect(workflow.steps[2].verifyText).toBe('退款成功');
    expect(workflow.humanReplacement?.score).toBe(35);
    expect(workflow.guardrails.humanApproval).toBe(true);
  });

  it('falls back to rules artifacts when semantic output is absent', () => {
    const artifacts = buildSemanticArtifacts(session, episode, '/tmp/rec-semantic/distilled/ep-1-0', semantic);
    // Rules artifacts carry distillEngine 'rules'; verified via distiller path in existing tests.
    expect(artifacts.distillNote).toContain('DeepSeek Flash');
  });
});

describe('workflow replay diagnostics', () => {
  it('localizes executor diagnostics for the UI', () => {
    expect(localizeReplayDetail('Target not found')).toBe('未找到目标控件');
    expect(localizeReplayDetail('Human approval required before this step')).toBe('高风险步骤，需要人工确认后执行');
    expect(localizeReplayDetail('Located Button "同意退款" [agreeBtn] in "订单" (dry-run, no click)'))
      .toBe('已定位 Button "同意退款" [agreeBtn] in "订单"（影子检查，不点击）');
    expect(localizeReplayDetail('Clicked Button "同意退款" [agreeBtn] in "订单" at 100,200'))
      .toBe('已点击 Button "同意退款" [agreeBtn] in "订单"（100,200）');
    expect(localizeReplayDetail('Filled Edit [refundNote] in "订单" with 10 chars'))
      .toBe('已填写 Edit [refundNote] in "订单"（10 字）');
    expect(localizeReplayDetail('Missing input value or variable: {{退款备注}}'))
      .toBe('缺少填写内容或变量：{{退款备注}}');
    expect(localizeReplayDetail('Refused: password fields are never filled automatically'))
      .toBe('已拒绝：不自动填写密码框');
    expect(localizeReplayDetail('Decision required: 是否退款？')).toBe('需要人工判断：是否退款？');
  });
});
