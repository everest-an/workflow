import { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  ChevronDown,
  KeyRound,
  Loader2,
  Mic,
  Monitor,
  Radio,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { LiveContextDto, LiveStatusDto } from '../types/electron';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  meta?: string;
}

const QUICK_PROMPTS = [
  '我现在这个页面是做什么的？',
  '下一步该点哪里？',
  '帮我检查一下有没有漏填的字段。',
];

export default function Live() {
  const api = window.electronAPI;
  const [status, setStatus] = useState<LiveStatusDto | null>(null);
  const [context, setContext] = useState<LiveContextDto | null>(null);
  const [contextLoading, setContextLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [speakEnabled, setSpeakEnabled] = useState(true);
  const [voice, setVoice] = useState('Cherry');
  const [language, setLanguage] = useState<'zh-CN' | 'en-GB'>('zh-CN');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [keyInput, setKeyInput] = useState('');
  const [savingKey, setSavingKey] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const queueRef = useRef<string[]>([]);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const loadStatus = async () => {
    const next = await api?.liveStatus?.();
    if (next) {
      setStatus(next);
      const saved = localStorage.getItem('workflow-live-voice');
      const valid = next.voices?.some((item) => item.id === saved) ? saved : next.defaultVoice;
      setVoice(valid || 'Cherry');
    }
  };

  const refreshContext = async () => {
    if (!api?.liveContext) return;
    setContextLoading(true);
    try {
      const result = await api.liveContext();
      if (result.success && result.context) {
        setContext(result.context);
      } else {
        setError(result.error || '读取当前窗口失败');
      }
    } finally {
      setContextLoading(false);
    }
  };

  useEffect(() => {
    void loadStatus();
    void refreshContext();
    return () => {
      queueRef.current = [];
      audioRef.current?.pause();
      void api?.liveStopSpeak?.();
    };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, busy]);

  const stopSpeaking = () => {
    queueRef.current = [];
    if (audioRef.current) {
      try { audioRef.current.pause(); } catch { /* ignore */ }
      audioRef.current = null;
    }
    setSpeaking(false);
    void api?.liveStopSpeak?.();
  };

  const playNextChunk = () => {
    const next = queueRef.current.shift();
    if (!next) {
      setSpeaking(false);
      audioRef.current = null;
      return;
    }
    const audio = new Audio(`data:audio/wav;base64,${next}`);
    audioRef.current = audio;
    setSpeaking(true);
    audio.onended = () => playNextChunk();
    audio.onerror = () => {
      setSpeaking(false);
      setError('语音播放失败');
    };
    void audio.play().catch(() => {
      setSpeaking(false);
      setError('浏览器阻止了语音播放');
    });
  };

  const speak = async (text: string) => {
    if (!api?.liveSpeak || !speakEnabled) return;
    stopSpeaking();
    try {
      const result = await api.liveSpeak(text, voice, language);
      if (!result.success || !result.chunks?.length) {
        if (result.error) setError(result.error);
        return;
      }
      queueRef.current = [...result.chunks];
      playNextChunk();
    } catch (err: any) {
      setError(err?.message || '语音合成失败');
    }
  };

  const ask = async (questionText: string) => {
    const question = questionText.trim();
    if (!question || busy) return;
    stopSpeaking();
    setError('');
    setNotice('');
    setInput('');
    const previous = messages.slice(-10).map((item) => ({ role: item.role, content: item.content }));
    setMessages((prev) => [...prev, { role: 'user', content: question }]);
    setBusy(true);
    try {
      const result = await api?.liveAsk?.({ question, history: previous });
      if (!result?.success || !result.reply) {
        if (result?.code === 'NO_API_KEY') {
          setError(result.error || '未配置 DeepSeek API Key');
          void loadStatus();
        } else {
          setError(result?.error || '请求失败');
        }
        return;
      }
      const meta = result.latencyMs ? `${(result.latencyMs / 1000).toFixed(1)}s · ${result.context?.controlCount ?? 0} 个控件` : undefined;
      setMessages((prev) => [...prev, { role: 'assistant', content: result.reply!, meta }]);
      if (speakEnabled && result.speechText) {
        void speak(result.speechText);
      }
    } finally {
      setBusy(false);
    }
  };

  const listen = async () => {
    if (!api?.liveListen || listening || busy) return;
    stopSpeaking();
    setError('');
    setListening(true);
    try {
      const result = await api.liveListen(language);
      if (result.success && result.text) {
        await ask(result.text);
      } else {
        setError(result.error || '没有听清');
      }
    } finally {
      setListening(false);
    }
  };

  const saveKey = async () => {
    if (!api?.liveSetKey || !keyInput.trim()) return;
    setSavingKey(true);
    try {
      const result = await api.liveSetKey(keyInput.trim());
      if (result.success) {
        setKeyInput('');
        setNotice('DeepSeek API Key 已保存到本机');
        await loadStatus();
      } else {
        setError(result.error || '保存失败');
      }
    } finally {
      setSavingKey(false);
    }
  };

  const changeVoice = (next: string) => {
    setVoice(next);
    localStorage.setItem('workflow-live-voice', next);
  };

  return (
    <div className="mx-auto max-w-5xl px-6 py-8">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04]">
              <Radio size={18} className="text-emerald-400" />
            </span>
            <div>
              <h1 className="text-2xl font-semibold text-zinc-100">WorkFlow Live</h1>
              <p className="mt-0.5 text-sm text-zinc-400">
                看当前窗口、回答问题、用自然语音说给你听。保守模式：只给建议，不会自动点击或提交。
              </p>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3 py-1.5 text-[11px] text-emerald-300">
            <ShieldCheck size={13} /> 只读建议
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-[11px] text-zinc-400">
            <Sparkles size={13} /> {status?.model || 'deepseek-flash'}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-[11px] text-zinc-400">
            <AudioLines size={13} /> Qwen3-TTS
          </span>
        </div>
      </div>

      {error && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          <span className="mt-1 h-1.5 w-1.5 flex-shrink-0 rounded-full bg-amber-400" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="mb-4 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          {notice}
        </div>
      )}

      {status && !status.hasKey && (
        <div className="mb-4 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          <div className="flex items-center gap-2 text-sm font-medium text-zinc-200">
            <KeyRound size={15} /> 配置 DeepSeek API Key
          </div>
          <p className="mt-1 text-xs text-zinc-500">
            本机没有检测到 DeepSeek Key。填入后将保存在本机用户数据目录，仅用于调用 deepseek-flash。
          </p>
          <div className="mt-3 flex gap-2">
            <input
              type="password"
              value={keyInput}
              onChange={(event) => setKeyInput(event.target.value)}
              placeholder="sk-..."
              className="flex-1 rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-zinc-200 placeholder:text-zinc-600 focus:border-white/20 focus:outline-none"
            />
            <button
              onClick={saveKey}
              disabled={savingKey || !keyInput.trim()}
              className="inline-flex items-center gap-2 rounded-xl bg-white/[0.1] px-4 py-2 text-sm text-zinc-200 transition hover:bg-white/[0.16] disabled:opacity-40"
            >
              {savingKey ? <Loader2 size={14} className="animate-spin" /> : null}
              保存
            </button>
          </div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1.45fr_0.85fr]">
        <section className="flex min-h-[520px] flex-col rounded-2xl border border-white/10 bg-white/[0.03]">
          <div className="flex-1 space-y-4 overflow-y-auto p-5" style={{ maxHeight: '560px' }}>
            {messages.length === 0 && (
              <div className="flex h-full flex-col items-center justify-center py-10 text-center">
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04]">
                  <Mic size={20} className="text-zinc-400" />
                </span>
                <p className="mt-4 text-sm text-zinc-300">点下面的麦克风说一句话，或者直接打字。</p>
                <p className="mt-1 max-w-sm text-xs leading-relaxed text-zinc-500">
                  我会读取当前前台窗口的控件树，用 DeepSeek Flash 回答，再用 Qwen3-TTS 自然语音播报。
                  默认不发送截图，不读取密码框。
                </p>
              </div>
            )}
            {messages.map((message, index) => (
              <div key={index} className={`flex ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                    message.role === 'user'
                      ? 'bg-emerald-500/15 text-emerald-100'
                      : 'border border-white/10 bg-black/20 text-zinc-200'
                  }`}
                >
                  <div className="whitespace-pre-wrap">{message.content}</div>
                  {message.role === 'assistant' && (
                    <div className="mt-2 flex items-center gap-2 text-[10px] text-zinc-500">
                      {message.meta && <span>{message.meta}</span>}
                      {speakEnabled && (
                        <button
                          onClick={() => void speak(message.content)}
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200"
                        >
                          <Volume2 size={11} /> 重播
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {busy && (
              <div className="flex justify-start">
                <div className="inline-flex items-center gap-2 rounded-2xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-zinc-400">
                  <Loader2 size={14} className="animate-spin" /> 想一下…
                </div>
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          <div className="border-t border-white/10 p-4">
            <div className="mb-2 flex flex-wrap gap-1.5">
              {QUICK_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  onClick={() => void ask(prompt)}
                  disabled={busy}
                  className="rounded-full border border-white/10 px-2.5 py-1 text-[11px] text-zinc-400 transition hover:bg-white/[0.06] hover:text-zinc-200 disabled:opacity-40"
                >
                  {prompt}
                </button>
              ))}
            </div>
            <div className="flex items-end gap-2">
              <textarea
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    void ask(input);
                  }
                }}
                rows={2}
                placeholder="问点什么，比如：下一步该点哪里？"
                className="min-h-[46px] flex-1 resize-none rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-zinc-200 placeholder:text-zinc-600 focus:border-white/20 focus:outline-none"
              />
              <button
                onClick={() => void ask(input)}
                disabled={busy || !input.trim()}
                className="inline-flex h-[46px] items-center gap-1.5 rounded-xl bg-white/[0.1] px-4 text-sm text-zinc-200 transition hover:bg-white/[0.16] disabled:opacity-40"
              >
                <Send size={14} /> 发送
              </button>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                onClick={() => void listen()}
                disabled={listening || busy}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition disabled:opacity-50 ${
                  listening
                    ? 'bg-red-500 text-white'
                    : 'bg-emerald-500 text-black hover:bg-emerald-400'
                }`}
              >
                {listening ? <Loader2 size={15} className="animate-spin" /> : <Mic size={15} />}
                {listening ? '正在听…' : '点一下说话'}
              </button>
              {speaking && (
                <button
                  onClick={stopSpeaking}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/15 px-3 py-2 text-sm text-zinc-300 hover:bg-white/[0.06]"
                >
                  <Square size={12} fill="currentColor" /> 停止朗读
                </button>
              )}
              <button
                onClick={() => {
                  if (speakEnabled) stopSpeaking();
                  setSpeakEnabled((prev) => !prev);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 px-3 py-2 text-xs text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200"
              >
                {speakEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
                {speakEnabled ? '语音播报：开' : '语音播报：关'}
              </button>
            </div>
          </div>
        </section>

        <aside className="space-y-4">
          <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-medium text-zinc-200">
                <Monitor size={15} /> 当前屏幕
              </div>
              <button
                onClick={() => void refreshContext()}
                disabled={contextLoading}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200 disabled:opacity-50"
              >
                <RefreshCw size={12} className={contextLoading ? 'animate-spin' : ''} /> 刷新
              </button>
            </div>
            <div className="mt-3 rounded-xl border border-white/10 bg-black/20 p-3">
              <div className="truncate text-sm font-medium text-zinc-200">{context?.title || '未读取到窗口'}</div>
              <div className="mt-1 text-xs text-zinc-500">
                {context?.process || '—'} · {context?.controls?.length || 0} 个可访问控件
              </div>
            </div>
            {context && context.controls.length > 0 && (
              <details className="group mt-3">
                <summary className="flex cursor-pointer list-none items-center justify-between rounded-lg px-1 py-1 text-xs text-zinc-400 hover:text-zinc-200">
                  <span>查看控件列表</span>
                  <ChevronDown size={13} className="transition group-open:rotate-180" />
                </summary>
                <div className="mt-2 max-h-52 space-y-1 overflow-y-auto pr-1">
                  {context.controls.slice(0, 60).map((control, index) => (
                    <div key={index} className="truncate text-[11px] text-zinc-500">
                      <span className="text-zinc-400">{control.role}</span>
                      {control.name ? ` · ${control.name}` : ''}
                      {control.value ? ` · ${control.value}` : ''}
                    </div>
                  ))}
                </div>
              </details>
            )}
            <p className="mt-3 text-[11px] leading-relaxed text-zinc-600">
              只采集窗口标题和控件树，不发送截图；密码框内容自动隐藏。回答文本会发送给 DeepSeek Flash，
              朗读文本会发送给通义 Qwen3-TTS。
            </p>
          </section>

          <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <div className="text-sm font-medium text-zinc-200">语音</div>
            <label className="mt-3 block text-xs text-zinc-500">
              音色
              <select
                value={voice}
                onChange={(event) => changeVoice(event.target.value)}
                className="mt-1.5 w-full rounded-lg border border-white/10 bg-black/30 px-2.5 py-2 text-sm text-zinc-200 focus:border-white/20 focus:outline-none"
              >
                {(status?.voices || []).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {item.description}
                  </option>
                ))}
              </select>
            </label>
            <label className="mt-3 block text-xs text-zinc-500">
              识别语言
              <select
                value={language}
                onChange={(event) => setLanguage(event.target.value as 'zh-CN' | 'en-GB')}
                className="mt-1.5 w-full rounded-lg border border-white/10 bg-black/30 px-2.5 py-2 text-sm text-zinc-200 focus:border-white/20 focus:outline-none"
              >
                <option value="zh-CN">中文（普通话）</option>
                <option value="en-GB">English</option>
              </select>
            </label>
            <p className="mt-3 text-[11px] leading-relaxed text-zinc-600">
              语音合成使用通义 Qwen3-TTS-Flash 神经音色；语音识别使用本机 Windows 语音识别。
              {status && !status.ttsReady && ' 当前未检测到 DashScope Key，无法语音播报。'}
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}
