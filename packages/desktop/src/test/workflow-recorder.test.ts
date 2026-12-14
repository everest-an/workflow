import { describe, expect, it } from 'vitest';
import { buildArtifacts, parseEvents, segmentEpisodes, slugify } from '../../electron/workflow-recorder/distiller';
import { RecorderEvent, RecorderSession } from '../../electron/workflow-recorder/types';

function event(partial: Partial<RecorderEvent> & { time: number; type: RecorderEvent['type'] }): RecorderEvent {
  return {
    ts: new Date(partial.time).toISOString(),
    ...partial,
  } as RecorderEvent;
}

describe('workflow recorder distiller', () => {
  it('segments a refund workflow and matches the ecommerce template', () => {
    const base = 1_700_000_000_000;
    const events: RecorderEvent[] = [
      event({ time: base, type: 'session-start' }),
      event({ time: base + 1000, type: 'window', process: 'chrome', title: '客服后台 - 订单列表' }),
      event({
        time: base + 2000,
        type: 'click',
        process: 'chrome',
        title: '客服后台 - 订单 #A1024',
        target: { role: 'Button', name: '查询订单', automationId: 'search-order' },
      }),
      event({
        time: base + 4000,
        type: 'click',
        process: 'chrome',
        title: '客服后台 - 订单 #A1024',
        target: { role: 'Button', name: '同意退款', automationId: 'refund-approve' },
      }),
      event({
        time: base + 6000,
        type: 'text-input',
        process: 'chrome',
        title: '客服后台 - 订单 #A1024',
        target: { role: 'Edit', name: '退款备注', automationId: 'refund-note' },
        redacted: true,
      }),
      event({ time: base + 8000, type: 'idle', durationMs: 120000 }),
    ];

    const parsed = parseEvents(events.map((item) => JSON.stringify(item)).join('\n'));
    expect(parsed).toHaveLength(events.length);

    const episodes = segmentEpisodes(parsed);
    expect(episodes).toHaveLength(1);
    expect(episodes[0].templateId).toBe('ecommerce-refund');
    expect(episodes[0].steps.length).toBeGreaterThanOrEqual(3);
    expect(episodes[0].confidence).toBeGreaterThan(0.5);
    expect(episodes[0].steps.some((step) => step.action === 'click' && step.target?.automationId === 'refund-approve')).toBe(true);
  });

  it('builds SOP, workflow JSON and a SKILL.md draft with human approval', () => {
    const base = 1_700_000_000_000;
    const events = [
      event({ time: base, type: 'window', process: 'chrome', title: '商品上架 - 编辑' }),
      event({
        time: base + 1000,
        type: 'click',
        process: 'chrome',
        title: '商品上架 - 编辑',
        target: { role: 'Button', name: '发布商品', automationId: 'publish' },
      }),
      event({
        time: base + 2000,
        type: 'click',
        process: 'chrome',
        title: '商品上架 - 编辑',
        target: { role: 'Edit', name: '商品标题' },
      }),
    ];
    const episodes = segmentEpisodes(events);
    expect(episodes).toHaveLength(1);

    const session: RecorderSession = {
      id: 'rec-test',
      name: '商品上架',
      startedAt: new Date(base).toISOString(),
      status: 'analyzed',
      platform: 'win32',
      eventCount: events.length,
      screenshotCount: 0,
      blocklist: [],
    };
    const artifacts = buildArtifacts(session, episodes[0], '/tmp/rec-test');
    expect(artifacts.sopMarkdown).toContain('操作步骤');
    expect(artifacts.sopMarkdown).toContain('发布商品');
    expect(artifacts.workflow.guardrails.humanApproval).toBe(true);
    expect(artifacts.workflow.steps.length).toBeGreaterThan(0);
    expect(artifacts.skillMarkdown).toContain('人工确认后执行');
    expect(artifacts.skillSlug).toContain('rec-');
  });

  it('slugifies mixed Chinese and English titles', () => {
    expect(slugify('电商退款 / Refund Flow')).toContain('refund');
    expect(slugify('')).toBe('recorded-workflow');
  });
});
