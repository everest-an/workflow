import { useEffect, useState } from 'react';
import { Cpu, Download, Gauge, Play, RotateCcw, Square } from 'lucide-react';
import type { LocalModelStatusPayload } from '../../types/electron';

const STATE_LABEL: Record<LocalModelStatusPayload['state'], string> = {
  idle: '未启动 / Idle',
  checking: '检测硬件 / Checking hardware',
  downloading: '下载中 / Downloading',
  starting: '启动中 / Starting',
  ready: '运行中 / Running',
  error: '出错 / Error',
};

export default function LocalModelPanel() {
  const [status, setStatus] = useState<LocalModelStatusPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const api = typeof window !== 'undefined' ? window.electronAPI : undefined;

  useEffect(() => {
    if (!api?.localModelGetStatus) return;
    let alive = true;
    api.localModelGetStatus().then((s) => {
      if (alive) setStatus(s);
    }).catch(() => undefined);
    const unsubscribe = api.onLocalModelStatus?.((s) => setStatus(s));
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, [api]);

  const run = async (fn?: () => Promise<LocalModelStatusPayload>) => {
    if (!fn) return;
    setBusy(true);
    try {
      const next = await fn();
      setStatus(next);
    } catch (err) {
      setStatus({
        state: 'error',
        message: err instanceof Error ? err.message : String(err),
        progress: 0,
      });
    } finally {
      setBusy(false);
    }
  };

  const state = status?.state ?? 'idle';
  const hardware = status?.hardware;
  const ready = state === 'ready';
  const available = Boolean(api?.localModelEnsure);

  return (
    <section className="ui-surface border border-white/[0.06] rounded-2xl p-5 space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.06] text-zinc-200">
            <Cpu size={16} />
          </span>
          <div>
            <div className="text-sm font-semibold text-zinc-100">本地小模型 / Local model</div>
            <div className="text-[12px] text-zinc-500">开箱即用，无 API Key、无调用次数限制</div>
          </div>
        </div>
        <span className={`text-[11px] px-2 py-1 rounded-full border ${
          ready
            ? 'border-white/25 text-white'
            : state === 'error'
              ? 'border-white/20 text-zinc-300'
              : 'border-white/10 text-zinc-500'
        }`}>
          {STATE_LABEL[state]}
        </span>
      </div>

      {hardware && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-zinc-500">
          <span>内存 {hardware.ramGb} GB</span>
          <span>显存 {hardware.vramGb} GB{hardware.unifiedMemory ? '（统一内存）' : ''}</span>
          {hardware.gpuName && <span className="truncate max-w-[240px]">{hardware.gpuName}</span>}
          <span>{hardware.cpuCores} 线程</span>
        </div>
      )}

      <div className="text-[13px] text-zinc-300">
        {status?.modelLabel || '尚未选择模型'}
        {status?.message ? <span className="text-zinc-500"> · {status.message}</span> : null}
      </div>

      {(state === 'downloading' || state === 'starting') && (
        <div className="space-y-1">
          <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
            <div
              className="h-full bg-white/70 transition-all"
              style={{ width: `${Math.max(4, Math.round((status?.progress ?? 0) * 100))}%` }}
            />
          </div>
          <div className="text-[11px] text-zinc-500">{Math.round((status?.progress ?? 0) * 100)}%</div>
        </div>
      )}

      {ready && status?.modelId && (
        <div className="text-[12px] text-zinc-500">
          已接入 WorkFlow：在「聊天」页的模型选择器里选择 <code className="text-zinc-300">workflow-local</code>（{status.modelId}）即可使用本地模型。
        </div>
      )}

      {status?.baseUrl && (
        <div className="text-[12px] text-zinc-500">
          本地接口 <code className="text-zinc-300">{status.baseUrl}</code>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy || !available}
          onClick={() => run(() => api!.localModelEnsure!())}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-[13px] font-medium bg-white text-zinc-900 hover:bg-zinc-200 disabled:opacity-50 transition-colors"
        >
          <Play size={14} /> {ready ? '重新检测' : '启动本地模型'}
        </button>
        <button
          type="button"
          disabled={busy || !available || !ready}
          onClick={() => run(() => api!.localModelRetune!())}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-[13px] font-medium border border-white/15 text-zinc-200 hover:bg-white/[0.06] disabled:opacity-40 transition-colors"
        >
          <Gauge size={14} /> 重新调参
        </button>
        <button
          type="button"
          disabled={busy || !available || !ready}
          onClick={() => run(() => api!.localModelStop!())}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-[13px] font-medium border border-white/10 text-zinc-400 hover:bg-white/[0.04] disabled:opacity-40 transition-colors"
        >
          <Square size={13} /> 停止
        </button>
        {state === 'error' && (
          <button
            type="button"
            disabled={busy || !available}
            onClick={() => run(() => api!.localModelEnsure!())}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-[13px] font-medium border border-white/15 text-zinc-200 hover:bg-white/[0.06] disabled:opacity-40 transition-colors"
          >
            <RotateCcw size={14} /> 自动修复
          </button>
        )}
      </div>

      {state === 'error' && status?.error && (
        <div className="text-[12px] text-zinc-400 border border-white/10 rounded-xl px-3 py-2 break-words">
          {status.error}
        </div>
      )}

      <div className="flex items-center gap-1.5 text-[11px] text-zinc-600">
        <Download size={12} /> 首次启动会下载 llama.cpp 运行时与对应档位权重，失败可断点续传
      </div>
    </section>
  );
}
