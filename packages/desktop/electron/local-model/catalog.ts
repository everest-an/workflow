import type { HardwareProfile, LocalModelSpec, LocalModelSelection, SelectionMode } from './types';

/**
 * Local model catalog.
 *
 * Every entry is an open-weight build that can run without an API key and
 * without usage limits. "uncensored" marks community abliterated/uncensored
 * post-processed builds — they are not official vendor weights.
 *
 * Quantization: Q4_K_M is the default for office work (best size/quality
 * trade-off). Context sizes are the *served* window we configure, not the
 * model's theoretical maximum, so memory stays predictable.
 */
export const LOCAL_MODEL_CATALOG: LocalModelSpec[] = [
  {
    id: 'qwen4-35b-a3b-abliterated',
    label: 'Qwen4 35B-A3B (abliterated)',
    family: 'Qwen4',
    paramsB: 35,
    activeParamsB: 3,
    moeLayers: 48,
    quant: 'Q4_K_M',
    contextTokens: 1_000_000,
    multimodal: true,
    uncensored: true,
    downloadSizeGb: 34.1,
    minVramGb: 23,
    minRamGb: 64,
    cpuFriendly: false,
    hfRepo: 'mradermacher/Qwen4-35B-A3B-abliterated-GGUF',
    ggufFile: 'Qwen4-35B-A3B-abliterated.Q4_K_M.gguf',
    mmprojFile: 'Qwen4-35B-A3B-abliterated.mmproj-f16.gguf',
    license: 'Apache-2.0',
    tier: 'ultra',
    summary: 'Full office workhorse: long documents, spreadsheets, meeting notes, code and screenshots.',
    strengths: ['百万级上下文，可整份读长文档', '原生多模态，能看截图/扫描件里的表格', '激活参数约 3B，24G 卡上速度快', '中文与代码能力成熟'],
    weaknesses: ['16G 显存容易溢出降速，建议 24G+', 'N-gram 查表可落内存/SSD，但吃系统内存'],
  },
  {
    id: 'qwen3.8-27b-abliterated',
    label: 'Qwen3.8 27B (abliterated)',
    family: 'Qwen3.8',
    paramsB: 27,
    quant: 'Q4_K_M',
    contextTokens: 262_144,
    multimodal: true,
    uncensored: true,
    downloadSizeGb: 16.3,
    minVramGb: 15,
    minRamGb: 24,
    cpuFriendly: false,
    hfRepo: 'huihui-ai/Huihui-Qwen3.8-27B-abliterated-GGUF',
    ggufFile: 'Huihui-Qwen3.8-27B-abliterated-UD-DW-Q4_K_M.gguf',
    mmprojFile: 'mmproj-model-bf16.gguf',
    license: 'Apache-2.0',
    tier: 'high',
    summary: 'Stable all-rounder for 16–24 GB cards: contracts, tables, formulas, reports.',
    strengths: ['生态成熟，GGUF 量化资源多', '写材料、合同梳理、表格公式稳定', '中文语感与格式输出可靠'],
    weaknesses: ['纯文本，不含截图识图', '长文档上限低于 35B-A3B 档'],
  },
  {
    id: 'nanbeige4.3-3b-uncensored',
    label: 'Nanbeige4.3 3B (uncensored)',
    family: 'Nanbeige',
    paramsB: 3,
    quant: 'Q4_K_M',
    contextTokens: 32_768,
    multimodal: false,
    uncensored: true,
    downloadSizeGb: 2.4,
    minVramGb: 4,
    minRamGb: 8,
    cpuFriendly: true,
    hfRepo: 'barozp/Nanbeige4.3-3B-Uncensored-GGUF',
    ggufFile: 'Nanbeige4.3-3B-Uncensored-Q4_K_M.gguf',
    license: 'Apache-2.0',
    tier: 'mid',
    summary: 'Lightweight always-on assistant with strong tool calling for automation and summaries.',
    strengths: ['显存占用低，可常驻', '工具调用/Agent 流程优先', '小体积下延迟低、耗电友好'],
    weaknesses: ['复杂推理与知识面不如 27B/35B', '不适合深度交叉校验长文档'],
  },
  {
    id: 'mythos-9b-unhinged',
    label: 'Mythos 9B Unhinged',
    family: 'Mythos',
    paramsB: 9,
    quant: 'Q4_K_M',
    contextTokens: 32_768,
    multimodal: false,
    uncensored: true,
    downloadSizeGb: 4.7,
    minVramGb: 8,
    minRamGb: 12,
    cpuFriendly: false,
    hfRepo: 'King3Djbl/mythos-9b-unhinged',
    ggufFile: 'mythos-9b-unhinged-Q4_K_M.gguf',
    license: 'Apache-2.0',
    tier: 'entry',
    summary: 'Zero-refusal generalist for simple office work and short code on 8–12 GB cards.',
    strengths: ['8G 卡可跑，部署简单', '小段代码、简单办公够用'],
    weaknesses: ['长文档和复杂业务弱一档', '知识面与结构化输出一般'],
  },
  {
    id: 'minicpm5-2b',
    label: 'MiniCPM5 2B',
    family: 'MiniCPM',
    paramsB: 2,
    quant: 'Q4_K_M',
    contextTokens: 32_768,
    multimodal: false,
    uncensored: false,
    downloadSizeGb: 1.45,
    minVramGb: 0,
    minRamGb: 4,
    cpuFriendly: true,
    hfRepo: 'mradermacher/MiniCPM5-2B-GGUF',
    ggufFile: 'MiniCPM5-2B.Q4_K_M.gguf',
    license: 'Apache-2.0',
    tier: 'light',
    summary: 'Fallback for low-memory laptops: fast pop-up helper, light vision.',
    strengths: ['内存占用极低，纯 CPU 也能跑', '延迟低，适合随手调用'],
    weaknesses: ['只适合辅助性任务', '不能承担复杂业务推理'],
  },
];

const TIER_RANK: Record<LocalModelSpec['tier'], number> = {
  ultra: 5,
  high: 4,
  mid: 3,
  entry: 2,
  light: 1,
};

/** Headroom kept free on the GPU so the desktop compositor never fights inference. */
const VRAM_HEADROOM_GB: Record<SelectionMode, number> = {
  'max-quality': 0,
  balanced: 1,
  'max-speed': 2,
};

function fitsVram(spec: LocalModelSpec, vramGb: number, headroom: number): boolean {
  if (spec.minVramGb === 0) return true;
  return vramGb >= spec.minVramGb + headroom;
}

function fitsRam(spec: LocalModelSpec, ramGb: number): boolean {
  // Leave room for the OS, the Electron app and the model's mmap working set.
  return ramGb >= spec.minRamGb;
}

function byTierDesc(a: LocalModelSpec, b: LocalModelSpec): number {
  return TIER_RANK[b.tier] - TIER_RANK[a.tier];
}

/**
 * Models that can run on this machine, best first.
 */
export function listUsableModels(
  hw: HardwareProfile,
  mode: SelectionMode = 'balanced',
): LocalModelSpec[] {
  const headroom = VRAM_HEADROOM_GB[mode];
  const gpuAvailable = hw.vramGb > 0 && !hw.unifiedMemory;
  const unified = hw.unifiedMemory;
  const sorted = [...LOCAL_MODEL_CATALOG].sort(byTierDesc);
  const usable: LocalModelSpec[] = [];

  for (const spec of sorted) {
    if (unified) {
      // Apple Silicon: one shared pool, keep ~30% free for the OS + app.
      const budget = hw.ramGb * 0.7;
      if (spec.minVramGb > 0 && budget < spec.minVramGb) continue;
      if (!fitsRam(spec, hw.ramGb)) continue;
      usable.push(spec);
      continue;
    }
    if (gpuAvailable) {
      if (!fitsVram(spec, hw.vramGb, headroom)) continue;
      if (!fitsRam(spec, hw.ramGb)) continue;
      usable.push(spec);
      continue;
    }
    // CPU-only / integrated graphics: only small, interactive builds.
    if (!spec.cpuFriendly) continue;
    if (!fitsRam(spec, hw.ramGb)) continue;
    usable.push(spec);
  }

  return usable;
}

/**
 * Pick the best local model for a machine.
 *
 * Rules (matching the office-work guidance):
 *  - 24 GB+ VRAM → Qwen4 35B-A3B (abliterated)
 *  - 16–24 GB VRAM → Qwen3.8 27B (abliterated)
 *  - 8–12 GB VRAM → Nanbeige 4.3 3B, Mythos 9B when more RAM is available
 *  - integrated GPU / CPU only → Nanbeige 3B or MiniCPM5 2B
 */
export function selectLocalModel(
  hw: HardwareProfile,
  mode: SelectionMode = 'balanced',
): LocalModelSelection {
  const headroom = VRAM_HEADROOM_GB[mode];
  const gpuAvailable = hw.vramGb > 0 && !hw.unifiedMemory;
  const unified = hw.unifiedMemory;
  const usable = listUsableModels(hw, mode);

  if (usable.length === 0) {
    const light = LOCAL_MODEL_CATALOG.find((m) => m.tier === 'light')!;
    return {
      model: light,
      fallback: null,
      cpuOnly: !gpuAvailable,
      reason: `Hardware is below every tier (${hw.ramGb.toFixed(0)} GB RAM, ${hw.vramGb.toFixed(0)} GB VRAM); using the smallest CPU-friendly model.`,
    };
  }

  const model = usable[0];
  const fallback = usable[1] ?? null;

  const budgetText = unified
    ? `${hw.ramGb.toFixed(0)} GB unified memory`
    : gpuAvailable
      ? `${hw.vramGb.toFixed(0)} GB VRAM / ${hw.ramGb.toFixed(0)} GB RAM`
      : `${hw.ramGb.toFixed(0)} GB RAM (CPU only)`;

  return {
    model,
    fallback,
    cpuOnly: !gpuAvailable && !unified,
    reason: `Selected ${model.label} for ${budgetText} (${mode}, ${headroom} GB headroom).`,
  };
}

/**
 * Next model to try when the current one lags.
 *
 * Returns null when the current model is already the smallest one that fits,
 * so the caller should tune runtime parameters instead of switching models.
 */
export function planSelfRepair(
  current: LocalModelSpec,
  hw: HardwareProfile,
  mode: SelectionMode = 'balanced',
): LocalModelSpec | null {
  // Self-repair always moves to a *smaller* build, so order by footprint.
  const usable = listUsableModels(hw, mode).sort((a, b) => b.downloadSizeGb - a.downloadSizeGb);
  const index = usable.findIndex((m) => m.id === current.id);
  if (index === -1) {
    // Current model no longer fits the machine; fall back to the best fit.
    const bestFit = usable[0] ?? null;
    return bestFit && bestFit.id !== current.id ? bestFit : null;
  }
  return usable[index + 1] ?? null;
}
