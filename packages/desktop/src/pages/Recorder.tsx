import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  FolderOpen,
  ListChecks,
  Loader2,
  MinusCircle,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Wand2,
  XCircle,
} from 'lucide-react';
import type {
  RecorderArtifactsDto,
  RecorderEpisodeDto,
  RecorderSessionDto,
  ReplayReportDto,
  ReplayStepResultDto,
} from '../types/electron';

type StatusPayload = {
  recording: boolean;
  session: RecorderSessionDto | null;
  elapsedMs: number;
  eventCount: number;
};

function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function formatTime(ts?: string): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return ts;
  }
}

function statusBadge(status: RecorderSessionDto['status']): string {
  switch (status) {
    case 'recording':
      return 'bg-red-500/15 text-red-300 border-red-500/30';
    case 'analyzed':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    case 'error':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    default:
      return 'bg-white/5 text-zinc-400 border-white/10';
  }
}

function preferredLabel(value?: string): string {
  switch (value) {
    case 'playwright':
      return '浏览器脚本（Playwright）';
    case 'uia':
      return '桌面 UIA 回放';
    case 'api':
      return '系统 API';
    case 'human':
      return '以人工处理为主';
    default:
      return '待评估';
  }
}

function riskLabel(value?: string): string {
  switch (value) {
    case 'low':
      return '低风险';
    case 'medium':
      return '中风险';
    case 'high':
      return '高风险';
    default:
      return '风险未评估';
  }
}

function riskBadge(value?: string): string {
  switch (value) {
    case 'low':
      return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
    case 'medium':
      return 'border-amber-500/30 bg-amber-500/10 text-amber-300';
    case 'high':
      return 'border-red-500/30 bg-red-500/10 text-red-300';
    default:
      return 'border-white/10 bg-white/[0.04] text-zinc-400';
  }
}

function scoreColor(score: number): string {
  if (score >= 80) return 'text-emerald-300';
  if (score >= 50) return 'text-amber-300';
  return 'text-red-300';
}

function scoreBar(score: number): string {
  if (score >= 80) return 'bg-emerald-400';
  if (score >= 50) return 'bg-amber-400';
  return 'bg-red-400';
}

function reportStatusLabel(status: ReplayReportDto['status']): string {
  switch (status) {
    case 'success':
      return '全部通过';
    case 'awaiting_approval':
      return '等待人工确认';
    case 'stopped':
      return '已停止';
    case 'error':
      return '执行错误';
    default:
      return '有步骤失败';
  }
}

function reportStatusBadge(status: ReplayReportDto['status']): string {
  switch (status) {
    case 'success':
      return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
    case 'awaiting_approval':
      return 'border-amber-500/30 bg-amber-500/10 text-amber-300';
    case 'error':
    case 'failed':
      return 'border-red-500/30 bg-red-500/10 text-red-300';
    default:
      return 'border-white/10 bg-white/[0.04] text-zinc-400';
  }
}

function StepStatusIcon({ status }: { status: ReplayStepResultDto['status'] }) {
  if (status === 'pass') return <CheckCircle2 size={14} className="mt-0.5 flex-shrink-0 text-emerald-400" />;
  if (status === 'fail') return <XCircle size={14} className="mt-0.5 flex-shrink-0 text-red-400" />;
  if (status === 'awaiting_approval') return <ShieldAlert size={14} className="mt-0.5 flex-shrink-0 text-amber-400" />;
  return <MinusCircle size={14} className="mt-0.5 flex-shrink-0 text-zinc-600" />;
}

function stepStatusLabel(status: ReplayStepResultDto['status']): string {
  switch (status) {
    case 'pass':
      return '通过';
    case 'fail':
      return '失败';
    case 'awaiting_approval':
      return '待确认';
    default:
      return '跳过';
  }
}

export default function Recorder() {
  const api = window.electronAPI;
  const [status, setStatus] = useState<StatusPayload>({ recording: false, session: null, elapsedMs: 0, eventCount: 0 });
  const [sessions, setSessions] = useState<RecorderSessionDto[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [episodes, setEpisodes] = useState<RecorderEpisodeDto[]>([]);
  const [artifacts, setArtifacts] = useState<RecorderArtifactsDto | null>(null);
  const [name, setName] = useState('');
  const [blocklist, setBlocklist] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [tab, setTab] = useState<'sop' | 'workflow' | 'skill'>('sop');
  const [replayReport, setReplayReport] = useState<ReplayReportDto | null>(null);
  const [replayBusy, setReplayBusy] = useState<'dry-run' | 'run' | 'approve' | 'stop' | null>(null);
  const [variables, setVariables] = useState<Record<string, string>>({});

  const selected = useMemo(
    () => sessions.find((session) => session.id === selectedId) || null,
    [sessions, selectedId],
  );

  const requiredVariables = useMemo(() => {
    if (!artifacts) return [] as string[];
    const names = new Set<string>(artifacts.automation?.variables || []);
    const steps = ((artifacts.workflow as any)?.steps || []) as Array<{ value?: unknown }>;
    for (const step of steps) {
      if (typeof step?.value !== 'string') continue;
      for (const match of step.value.matchAll(/\{\{([^}]+)\}\}/g)) {
        const name = match[1].trim();
        if (name) names.add(name);
      }
    }
    return Array.from(names);
  }, [artifacts]);

  const loadSessions = async () => {
    if (!api?.workflowRecorderList) return;
    const result = await api.workflowRecorderList();
    if (result?.success) setSessions(result.sessions || []);
  };

  const loadSession = async (id: string) => {
    if (!api?.workflowRecorderGet) return;
    setSelectedId(id);
    setArtifacts(null);
    setReplayReport(null);
    setVariables({});
    const result = await api.workflowRecorderGet(id);
    if (result?.success) {
      setEpisodes(result.episodes || []);
    } else {
      setEpisodes([]);
      setError(result?.error || '无法读取录制会话');
    }
  };

  useEffect(() => {
    void loadSessions();
    const timer = setInterval(async () => {
      if (!api?.workflowRecorderStatus) return;
      try {
        const next = await api.workflowRecorderStatus();
        setStatus(next);
      } catch {
        // ignore
      }
    }, 2000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!status.recording && status.session?.id && !selectedId) {
      setSelectedId(status.session.id);
      void loadSession(status.session.id);
    }
  }, [status.recording, status.session?.id]);

  const start = async () => {
    if (!api?.workflowRecorderStart) return;
    setError('');
    setNotice('');
    setBusy('start');
    try {
      const result = await api.workflowRecorderStart({
        name: name.trim() || undefined,
        blocklist: blocklist.split(/[\n,，]/).map((item) => item.trim()).filter(Boolean),
      });
      if (!result.success) setError(result.error || '启动录制失败');
      else {
        setNotice('录制已开始。正常操作即可，密码框和黑名单应用不会采集。');
        await loadSessions();
        if (result.session?.id) await loadSession(result.session.id);
      }
    } finally {
      setBusy(null);
    }
  };

  const stop = async () => {
    if (!api?.workflowRecorderStop) return;
    setError('');
    setNotice('');
    setBusy('stop');
    try {
      const result = await api.workflowRecorderStop();
      if (!result.success) setError(result.error || '停止录制失败');
      else {
        setNotice('录制已停止并完成初步分析。检查步骤后再生成 Skill。');
        await loadSessions();
        if (result.session?.id) await loadSession(result.session.id);
      }
    } finally {
      setBusy(null);
    }
  };

  const analyze = async () => {
    if (!api?.workflowRecorderAnalyze || !selectedId) return;
    setError('');
    setBusy('analyze');
    try {
      const result = await api.workflowRecorderAnalyze(selectedId);
      if (!result.success) setError(result.error || '分析失败');
      else {
        setEpisodes(result.episodes || []);
        setNotice(`已拆分为 ${result.episodes?.length || 0} 个流程片段。`);
        await loadSessions();
      }
    } finally {
      setBusy(null);
    }
  };

  const distill = async (episode: RecorderEpisodeDto) => {
    if (!api?.workflowRecorderDistill || !selectedId) return;
    setError('');
    setBusy(`distill:${episode.id}`);
    try {
      const result = await api.workflowRecorderDistill(selectedId, episode.id);
      if (!result.success || !result.artifacts) setError(result.error || '生成失败');
      else {
        setArtifacts(result.artifacts);
        setTab('sop');
        setReplayReport(null);
        const existing = await api.workflowRecorderReplayReport?.(selectedId, episode.id);
        if (existing?.success && existing.report) setReplayReport(existing.report);
      }
    } finally {
      setBusy(null);
    }
  };

  const runReplay = async (mode: 'dry-run' | 'run') => {
    if (!api?.workflowRecorderReplay || !selectedId || !artifacts) return;
    if (mode === 'run') {
      const ok = window.confirm(
        '回放执行会真实操作当前电脑的窗口和控件（点击、输入、按键）。\n建议先在测试环境或测试数据上运行；遇到高风险步骤会暂停等待你确认。\n\n确认开始回放？',
      );
      if (!ok) return;
    }
    setError('');
    setNotice('');
    setReplayBusy(mode);
    try {
      const result = await api.workflowRecorderReplay(selectedId, artifacts.episodeId, { mode, variables });
      if (result.report) setReplayReport(result.report);
      if (!result.success && result.error) {
        setError(result.error);
        return;
      }
      const report = result.report;
      if (!report) return;
      if (report.status === 'awaiting_approval') {
        setNotice(`回放已暂停：第 ${(report.awaitingIndex ?? 0) + 1} 步需要人工确认。`);
      } else if (mode === 'dry-run') {
        setNotice(`影子检查完成：${report.passed}/${report.total} 步可定位${report.failed > 0 ? `，${report.failed} 步缺失或需补充变量` : ''}。`);
      } else if (report.status === 'success') {
        setNotice(`回放完成：${report.passed}/${report.total} 步通过。`);
      } else {
        setNotice(`回放结束：${report.passed} 步通过，${report.failed} 步失败。`);
      }
    } finally {
      setReplayBusy(null);
    }
  };

  const approveReplay = async () => {
    if (!api?.workflowRecorderReplayApprove || !selectedId || !artifacts) return;
    setError('');
    setNotice('');
    setReplayBusy('approve');
    try {
      const result = await api.workflowRecorderReplayApprove(selectedId, artifacts.episodeId, variables);
      if (result.report) setReplayReport(result.report);
      if (!result.success && result.error) {
        setError(result.error);
        return;
      }
      const report = result.report;
      if (report?.status === 'awaiting_approval') {
        setNotice(`已确认上一步，回放暂停在第 ${(report.awaitingIndex ?? 0) + 1} 步等待确认。`);
      } else if (report?.status === 'success') {
        setNotice(`回放完成：${report.passed}/${report.total} 步通过。`);
      } else if (report) {
        setNotice(`回放结束：${report.passed} 步通过，${report.failed} 步失败。`);
      }
    } finally {
      setReplayBusy(null);
    }
  };

  const stopReplay = async () => {
    if (!api?.workflowRecorderReplayStop || !selectedId || !artifacts) return;
    setReplayBusy('stop');
    try {
      await api.workflowRecorderReplayStop(selectedId, artifacts.episodeId);
      setNotice('已请求停止回放，正在结束当前步骤。');
    } finally {
      setReplayBusy(null);
    }
  };

  const installSkill = async (episode: RecorderEpisodeDto) => {
    if (!api?.workflowRecorderInstallSkill || !selectedId) return;
    setError('');
    setBusy(`install:${episode.id}`);
    try {
      const result = await api.workflowRecorderInstallSkill(selectedId, episode.id);
      if (!result.success) setError(result.error || '安装 Skill 失败');
      else setNotice(`Skill 已安装到：${result.path}`);
    } finally {
      setBusy(null);
    }
  };

  const remove = async (session: RecorderSessionDto) => {
    if (!api?.workflowRecorderDelete) return;
    if (!window.confirm(`删除录制「${session.name}」？截图和事件会一起删除。`)) return;
    setBusy(`delete:${session.id}`);
    try {
      const result = await api.workflowRecorderDelete(session.id);
      if (!result.success) setError(result.error || '删除失败');
      else {
        if (selectedId === session.id) {
          setSelectedId(null);
          setEpisodes([]);
          setArtifacts(null);
        }
        await loadSessions();
      }
    } finally {
      setBusy(null);
    }
  };

  const openFolder = async (session: RecorderSessionDto, episodeId?: string) => {
    await api?.workflowRecorderOpen?.(session.id, episodeId);
  };

  const currentSession = status.session?.id === selectedId ? status.session : selected;

  return (
    <div className="mx-auto max-w-5xl px-6 py-8">
      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-zinc-100">Workflow Recorder</h1>
          <p className="mt-1 max-w-2xl text-sm text-zinc-400">
            录一段真实工作，自动拆成流程片段，用 DeepSeek Flash 语义蒸馏生成 SOP、流程 JSON 和可安装的 Skill，
            并可通过影子检查 + UIA 回放把重复操作交给电脑执行；高风险步骤始终需要人工确认。
            默认不采集密码框、支付和黑名单应用；文本输入只记录“发生过输入”，不保存原文。
          </p>
        </div>
        <div className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs text-zinc-400">
          <ShieldCheck size={14} className="text-emerald-400" />
          本地采集 · 可删除 · 默认脱敏
        </div>
      </div>

      {error && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          <AlertTriangle size={16} className="mt-0.5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          <CheckCircle2 size={16} className="mt-0.5 flex-shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[1.1fr_0.9fr]">
        <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-zinc-200">当前录制</h2>
              <p className="mt-1 text-xs text-zinc-500">每分钟约几十条事件；截图只在点击时保存。</p>
            </div>
            <div className={`flex items-center gap-2 rounded-full border px-3 py-1 text-xs ${status.recording ? 'border-red-500/30 bg-red-500/10 text-red-300' : 'border-white/10 bg-white/[0.03] text-zinc-400'}`}>
              <span className={`h-2 w-2 rounded-full ${status.recording ? 'animate-pulse bg-red-400' : 'bg-zinc-600'}`} />
              {status.recording ? 'REC' : 'IDLE'}
            </div>
          </div>

          <div className="mt-5 flex items-center gap-6">
            <div>
              <div className="font-mono text-3xl font-semibold tracking-tight text-zinc-100">
                {formatDuration(status.recording ? status.elapsedMs : (status.session ? Date.parse(status.session.endedAt || '') - Date.parse(status.session.startedAt) : 0))}
              </div>
              <div className="mt-1 text-xs text-zinc-500">录制时长</div>
            </div>
            <div>
              <div className="font-mono text-3xl font-semibold tracking-tight text-zinc-100">
                {status.recording ? status.eventCount : status.session?.eventCount || 0}
              </div>
              <div className="mt-1 text-xs text-zinc-500">事件数</div>
            </div>
            <div>
              <div className="font-mono text-3xl font-semibold tracking-tight text-zinc-100">
                {status.session?.screenshotCount || 0}
              </div>
              <div className="mt-1 text-xs text-zinc-500">截图</div>
            </div>
          </div>

          <div className="mt-5 grid gap-3">
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="这次录制叫什么？例如：客服退款处理"
              disabled={status.recording}
              className="w-full rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-zinc-200 placeholder:text-zinc-600 focus:border-white/20 focus:outline-none disabled:opacity-50"
            />
            <textarea
              value={blocklist}
              onChange={(event) => setBlocklist(event.target.value)}
              placeholder="额外隐私黑名单（逗号或换行分隔，例如：1password, 银行, alipay）"
              rows={2}
              disabled={status.recording}
              className="w-full resize-none rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-zinc-200 placeholder:text-zinc-600 focus:border-white/20 focus:outline-none disabled:opacity-50"
            />
            <div className="flex flex-wrap items-center gap-2">
              {!status.recording ? (
                <button
                  onClick={start}
                  disabled={busy === 'start'}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-medium text-black transition hover:bg-emerald-400 disabled:opacity-50"
                >
                  {busy === 'start' ? <Loader2 size={16} className="animate-spin" /> : <span className="h-2.5 w-2.5 rounded-full bg-black" />}
                  开始录制
                </button>
              ) : (
                <button
                  onClick={stop}
                  disabled={busy === 'stop'}
                  className="inline-flex items-center gap-2 rounded-xl bg-red-500 px-4 py-2 text-sm font-medium text-white transition hover:bg-red-400 disabled:opacity-50"
                >
                  {busy === 'stop' ? <Loader2 size={16} className="animate-spin" /> : <Square size={14} fill="currentColor" />}
                  停止并分析
                </button>
              )}
              <button
                onClick={() => selected && void openFolder(selected)}
                disabled={!selected}
                className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-3 py-2 text-sm text-zinc-300 transition hover:bg-white/[0.06] disabled:opacity-40"
              >
                <FolderOpen size={15} />
                打开数据目录
              </button>
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-zinc-200">录制历史</h2>
            <button
              onClick={() => void loadSessions()}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200"
            >
              <RefreshCw size={13} /> 刷新
            </button>
          </div>
          <div className="mt-3 max-h-[360px] space-y-2 overflow-y-auto pr-1">
            {sessions.length === 0 && (
              <div className="rounded-xl border border-dashed border-white/10 px-4 py-8 text-center text-sm text-zinc-500">
                还没有录制。点“开始录制”，做一遍你的日常工作。
              </div>
            )}
            {sessions.map((session) => (
              <div
                key={session.id}
                className={`group rounded-xl border px-3 py-3 transition ${selectedId === session.id ? 'border-white/20 bg-white/[0.06]' : 'border-white/10 bg-black/10 hover:border-white/20'}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <button onClick={() => void loadSession(session.id)} className="min-w-0 flex-1 text-left">
                    <div className="truncate text-sm font-medium text-zinc-200">{session.name}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
                      <span className={`rounded-full border px-2 py-0.5 ${statusBadge(session.status)}`}>{session.status}</span>
                      <span>{formatTime(session.startedAt)}</span>
                      <span>{session.eventCount} 事件</span>
                    </div>
                  </button>
                  <div className="flex flex-shrink-0 items-center gap-1 opacity-0 transition group-hover:opacity-100">
                    <button
                      onClick={() => void openFolder(session)}
                      className="rounded-lg p-1.5 text-zinc-500 hover:bg-white/[0.08] hover:text-zinc-300"
                      title="打开目录"
                    >
                      <FolderOpen size={14} />
                    </button>
                    <button
                      onClick={() => void remove(session)}
                      className="rounded-lg p-1.5 text-zinc-500 hover:bg-red-500/10 hover:text-red-300"
                      title="删除"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {currentSession && (
        <section className="mt-5 rounded-2xl border border-white/10 bg-white/[0.03] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-zinc-200">{currentSession.name}</h2>
              <p className="mt-1 text-xs text-zinc-500">
                {formatTime(currentSession.startedAt)} · {currentSession.eventCount} 事件 · {currentSession.screenshotCount} 截图
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => void analyze()}
                disabled={busy === 'analyze' || currentSession.status === 'recording'}
                className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-3 py-2 text-sm text-zinc-300 transition hover:bg-white/[0.06] disabled:opacity-40"
              >
                {busy === 'analyze' ? <Loader2 size={15} className="animate-spin" /> : <ListChecks size={15} />}
                重新分析
              </button>
            </div>
          </div>

          <div className="mt-4 space-y-3">
            {episodes.length === 0 && (
              <div className="rounded-xl border border-dashed border-white/10 px-4 py-8 text-center text-sm text-zinc-500">
                还没有流程片段。停止录制后会自动分析，也可以点“重新分析”。
              </div>
            )}
            {episodes.map((episode) => (
              <div key={episode.id} className="rounded-xl border border-white/10 bg-black/10 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-zinc-200">{episode.title}</h3>
                      <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[11px] text-zinc-400">
                        {episode.templateName || '未分类'}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] text-zinc-500">
                        <Clock size={11} /> {formatDuration(episode.durationMs)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-zinc-500">
                      {episode.steps.length} 步 · {episode.apps.join('、') || '未识别应用'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-20">
                      <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                        <div className="h-full rounded-full bg-emerald-400" style={{ width: `${Math.round(episode.confidence * 100)}%` }} />
                      </div>
                      <div className="mt-1 text-right text-[10px] text-zinc-500">{Math.round(episode.confidence * 100)}%</div>
                    </div>
                    <button
                      onClick={() => void distill(episode)}
                      disabled={busy === `distill:${episode.id}`}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.08] px-2.5 py-1.5 text-xs text-zinc-200 transition hover:bg-white/[0.14] disabled:opacity-50"
                    >
                      {busy === `distill:${episode.id}` ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />}
                      生成
                    </button>
                    <button
                      onClick={() => void installSkill(episode)}
                      disabled={busy === `install:${episode.id}`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs text-emerald-300 transition hover:bg-emerald-500/15 disabled:opacity-50"
                    >
                      {busy === `install:${episode.id}` ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                      安装 Skill
                    </button>
                  </div>
                </div>

                <ol className="mt-3 space-y-1.5">
                  {episode.steps.slice(0, 6).map((step) => (
                    <li key={step.index} className="flex gap-2 text-xs text-zinc-400">
                      <span className="mt-0.5 w-5 flex-shrink-0 text-right text-zinc-600">{step.index}.</span>
                      <span className="min-w-0">
                        <span className="text-zinc-300">{step.description}</span>
                        {(step.app || step.window) && (
                          <span className="ml-2 text-zinc-600">{[step.app, step.window].filter(Boolean).join(' / ')}</span>
                        )}
                      </span>
                    </li>
                  ))}
                  {episode.steps.length > 6 && (
                    <li className="pl-7 text-xs text-zinc-600">... 还有 {episode.steps.length - 6} 步</li>
                  )}
                </ol>
              </div>
            ))}
          </div>
        </section>
      )}

      {artifacts && (() => {
        const score = artifacts.humanReplacementScore;
        const hasInsights = score != null || !!artifacts.goal || (artifacts.canAutomate?.length || 0) > 0
          || (artifacts.needsHuman?.length || 0) > 0 || !!artifacts.automation;
        return (
        <section className="mt-5 rounded-2xl border border-white/10 bg-white/[0.03] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-zinc-200">{artifacts.title}</h2>
                {artifacts.distillEngine === 'deepseek-flash' ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[11px] text-sky-300">
                    <Sparkles size={11} /> DeepSeek Flash 语义蒸馏
                  </span>
                ) : (
                  <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[11px] text-zinc-400">本地规则蒸馏</span>
                )}
              </div>
              <p className="mt-1 text-xs text-zinc-500">已生成 SOP、流程 JSON 和 Skill 草稿；可先做影子检查，再回放执行。</p>
            </div>
            <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-black/20 p-1">
              {[
                ['sop', 'SOP'],
                ['workflow', 'JSON'],
                ['skill', 'SKILL.md'],
              ].map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => setTab(id as 'sop' | 'workflow' | 'skill')}
                  className={`rounded-lg px-3 py-1.5 text-xs transition ${tab === id ? 'bg-white/[0.12] text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {artifacts.distillNote && artifacts.distillEngine !== 'deepseek-flash' && (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-500/[0.07] px-3 py-2 text-xs text-amber-200">
              <AlertTriangle size={14} className="mt-0.5 flex-shrink-0" />
              <span>{artifacts.distillNote}</span>
            </div>
          )}

          {hasInsights && (
            <div className="mt-4 grid gap-3 lg:grid-cols-[0.9fr_1.1fr]">
              <div className="rounded-xl border border-white/10 bg-black/20 p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-zinc-400">替代人评分（保守估计）</span>
                  {artifacts.automation?.risk && (
                    <span className={`rounded-full border px-2 py-0.5 text-[11px] ${riskBadge(artifacts.automation.risk)}`}>
                      {riskLabel(artifacts.automation.risk)}
                    </span>
                  )}
                </div>
                <div className="mt-2 flex items-end gap-2">
                  <span className={`font-mono text-4xl font-semibold ${score != null ? scoreColor(score) : 'text-zinc-500'}`}>
                    {score != null ? score : '—'}
                  </span>
                  <span className="pb-1 text-xs text-zinc-500">/ 100</span>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
                  <div className={`h-full rounded-full ${score != null ? scoreBar(score) : 'bg-zinc-700'}`} style={{ width: `${Math.max(0, Math.min(100, score ?? 0))}%` }} />
                </div>
                {artifacts.goal && (
                  <p className="mt-3 text-xs leading-relaxed text-zinc-400">{artifacts.goal}</p>
                )}
                <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-zinc-400">
                  <span className="rounded-lg border border-white/10 bg-white/[0.03] px-2 py-1">
                    推荐方式：{preferredLabel(artifacts.automation?.preferred)}
                  </span>
                  {artifacts.automation?.variables && artifacts.automation.variables.length > 0 && (
                    <span className="rounded-lg border border-white/10 bg-white/[0.03] px-2 py-1">
                      运行时变量：{artifacts.automation.variables.join('、')}
                    </span>
                  )}
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.04] p-4">
                  <div className="text-xs font-medium text-emerald-300">可自动化</div>
                  <ul className="mt-2 space-y-1 text-xs leading-relaxed text-zinc-400">
                    {(artifacts.canAutomate || []).length > 0 ? artifacts.canAutomate!.map((item, idx) => (
                      <li key={idx} className="flex gap-1.5"><span className="text-emerald-500/70">·</span><span>{item}</span></li>
                    )) : <li className="text-zinc-600">待评估</li>}
                  </ul>
                </div>
                <div className="rounded-xl border border-amber-500/20 bg-amber-500/[0.04] p-4">
                  <div className="text-xs font-medium text-amber-300">需要人判断 / 担责</div>
                  <ul className="mt-2 space-y-1 text-xs leading-relaxed text-zinc-400">
                    {(artifacts.needsHuman || []).length > 0 ? artifacts.needsHuman!.map((item, idx) => (
                      <li key={idx} className="flex gap-1.5"><span className="text-amber-500/70">·</span><span>{item}</span></li>
                    )) : <li className="text-zinc-600">无</li>}
                  </ul>
                </div>
              </div>
            </div>
          )}

          <div className="mt-4 rounded-xl border border-white/10 bg-black/20 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-zinc-200">回放执行（Windows UIA）</h3>
                <p className="mt-1 max-w-2xl text-xs text-zinc-500">
                  影子检查只定位控件、不点击不输入；回放执行会真实操作当前电脑，遇到标记为需人工确认的步骤会暂停，等你批准后继续。
                  仅用于你拥有授权的应用与数据。
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => void runReplay('dry-run')}
                  disabled={replayBusy !== null}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-zinc-200 transition hover:bg-white/[0.06] disabled:opacity-50"
                >
                  {replayBusy === 'dry-run' ? <Loader2 size={13} className="animate-spin" /> : <Eye size={13} />}
                  影子检查
                </button>
                <button
                  onClick={() => void runReplay('run')}
                  disabled={replayBusy !== null}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-medium text-black transition hover:bg-emerald-400 disabled:opacity-50"
                >
                  {replayBusy === 'run' ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
                  回放执行
                </button>
              </div>
            </div>

            {requiredVariables.length > 0 && (
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {requiredVariables.map((name) => (
                  <label key={name} className="block">
                    <span className="text-[11px] text-zinc-500">运行时填写：{name}</span>
                    <input
                      value={variables[name] || ''}
                      onChange={(event) => setVariables((prev) => ({ ...prev, [name]: event.target.value }))}
                      placeholder={`输入${name}`}
                      disabled={replayBusy !== null}
                      className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-white/20 focus:outline-none disabled:opacity-50"
                    />
                  </label>
                ))}
              </div>
            )}

            {replayBusy && (
              <div className="mt-3 flex items-center gap-2 text-xs text-zinc-400">
                <Loader2 size={14} className="animate-spin" />
                {replayBusy === 'dry-run'
                  ? '正在做影子检查（只读取 UIA 控件树，不点击、不输入）…'
                  : replayBusy === 'approve'
                    ? '正在继续回放…'
                    : replayBusy === 'stop'
                      ? '正在停止…'
                      : '正在回放执行…'}
              </div>
            )}

            {replayReport && (
              <div className="mt-4 rounded-xl border border-white/10 bg-black/30 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-zinc-200">
                      {replayReport.mode === 'dry-run' ? '影子检查结果' : '回放执行结果'}
                    </span>
                    <span className={`rounded-full border px-2 py-0.5 text-[11px] ${reportStatusBadge(replayReport.status)}`}>
                      {reportStatusLabel(replayReport.status)}
                    </span>
                  </div>
                  <div className="flex items-center gap-x-3 text-[11px] text-zinc-500">
                    <span>通过 <span className="text-emerald-300">{replayReport.passed}</span></span>
                    <span>失败 <span className={replayReport.failed > 0 ? 'text-red-300' : 'text-zinc-400'}>{replayReport.failed}</span></span>
                    <span>跳过 <span className="text-zinc-400">{replayReport.skipped}</span></span>
                    <span>共 {replayReport.total} 步</span>
                  </div>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
                  <div
                    className={`h-full rounded-full ${replayReport.failed > 0 ? 'bg-amber-400' : 'bg-emerald-400'}`}
                    style={{ width: `${Math.max(0, Math.min(100, replayReport.readyPercent))}%` }}
                  />
                </div>
                {replayReport.error && (
                  <div className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                    {replayReport.error}
                  </div>
                )}

                {replayReport.status === 'awaiting_approval' && (
                  <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                    <div className="flex items-start gap-2">
                      <ShieldAlert size={14} className="mt-0.5 flex-shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium">第 {(replayReport.awaitingIndex ?? 0) + 1} 步需要人工确认</div>
                        <div className="mt-1 break-words text-amber-200/80">{replayReport.awaitingDescription || '高风险步骤'}</div>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        onClick={() => void approveReplay()}
                        disabled={replayBusy !== null}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-medium text-black transition hover:bg-amber-300 disabled:opacity-50"
                      >
                        {replayBusy === 'approve' ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
                        批准并继续
                      </button>
                      <button
                        onClick={() => void stopReplay()}
                        disabled={replayBusy !== null}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-zinc-300 transition hover:bg-white/[0.06] disabled:opacity-50"
                      >
                        <Square size={12} /> 停止回放
                      </button>
                    </div>
                  </div>
                )}

                <ol className="mt-3 space-y-2">
                  {replayReport.steps.map((step) => (
                    <li key={step.index} className="flex gap-2 text-xs">
                      <StepStatusIcon status={step.status} />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-mono text-zinc-600">{step.index + 1}.</span>
                          <span className={step.status === 'fail' ? 'text-red-300' : step.status === 'awaiting_approval' ? 'text-amber-200' : 'text-zinc-300'}>
                            {step.description || step.action}
                          </span>
                          {step.humanApproval && (
                            <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-300">需人工确认</span>
                          )}
                          <span className="text-[10px] text-zinc-600">
                            {stepStatusLabel(step.status)}{step.durationMs ? ` · ${step.durationMs}ms` : ''}
                          </span>
                        </div>
                        {step.detail && (
                          <div className="mt-0.5 break-words text-[11px] text-zinc-500">{step.detail}</div>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>

          <pre className="mt-4 max-h-[520px] overflow-auto whitespace-pre-wrap rounded-xl border border-white/10 bg-black/30 p-4 text-xs leading-relaxed text-zinc-300">
            {tab === 'sop' ? artifacts.sopMarkdown : tab === 'workflow' ? JSON.stringify(artifacts.workflow, null, 2) : artifacts.skillMarkdown}
          </pre>
        </section>
        );
      })()}
    </div>
  );
}
