import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FolderOpen,
  ListChecks,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Square,
  Trash2,
  Wand2,
} from 'lucide-react';
import type {
  RecorderArtifactsDto,
  RecorderEpisodeDto,
  RecorderSessionDto,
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

  const selected = useMemo(
    () => sessions.find((session) => session.id === selectedId) || null,
    [sessions, selectedId],
  );

  const loadSessions = async () => {
    if (!api?.workflowRecorderList) return;
    const result = await api.workflowRecorderList();
    if (result?.success) setSessions(result.sessions || []);
  };

  const loadSession = async (id: string) => {
    if (!api?.workflowRecorderGet) return;
    setSelectedId(id);
    setArtifacts(null);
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
      }
    } finally {
      setBusy(null);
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
            录一段真实工作，自动拆成流程片段，生成 SOP、流程 JSON 和可安装的 Skill。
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

      {artifacts && (
        <section className="mt-5 rounded-2xl border border-white/10 bg-white/[0.03] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-zinc-200">{artifacts.title}</h2>
              <p className="mt-1 text-xs text-zinc-500">已生成 SOP、流程 JSON 和 Skill 草稿；安装后可在 Skills 页看到。</p>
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
          <pre className="mt-4 max-h-[520px] overflow-auto whitespace-pre-wrap rounded-xl border border-white/10 bg-black/30 p-4 text-xs leading-relaxed text-zinc-300">
            {tab === 'sop' ? artifacts.sopMarkdown : tab === 'workflow' ? JSON.stringify(artifacts.workflow, null, 2) : artifacts.skillMarkdown}
          </pre>
        </section>
      )}
    </div>
  );
}
