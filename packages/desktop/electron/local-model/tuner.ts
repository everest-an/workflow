import type { HardwareProfile, LocalModelSpec } from './types';

export interface LaunchPlan {
  model: LocalModelSpec;
  port: number;
  /** Served context window. */
  ctx: number;
  threads: number;
  /** -1 / 99 means "all layers on GPU"; 0 means CPU only. */
  gpuLayers: number;
  mmproj: boolean;
  /** llama-server CLI arguments (without the binary). */
  args: string[];
  /** Tuning step this plan was generated at (0 = first launch). */
  step: number;
}

export interface PlanInput {
  port: number;
  modelPath: string;
  mmprojPath?: string | null;
  /** Retry step: 0 first launch, 1..n after a "tune" verdict. */
  step?: number;
}

const MIN_CTX = 4096;

function baseContextFor(hw: HardwareProfile): number {
  if (hw.ramGb >= 96) return 131_072;
  if (hw.ramGb >= 64) return 65_536;
  if (hw.ramGb >= 32) return 32_768;
  if (hw.ramGb >= 12) return 16_384;
  return 8_192;
}

/**
 * OpenClaw's coding agent prompt + tool schemas already take several thousand
 * tokens, so an 8k window overflows before the first reply. Small models are
 * cheap to cache, so give them a floor that can hold an agent turn when the
 * machine has room for the KV cache.
 */
function contextFloorFor(hw: HardwareProfile, model: LocalModelSpec, base: number): number {
  if (model.downloadSizeGb > 6) return base;
  const gpuRoom = hw.unifiedMemory ? hw.ramGb : hw.vramGb;
  // OpenClaw's baseline agent prompt (tools + skills + memory recall) is ~14–19k
  // tokens even with the minimal tool profile, and its prompt budget is 75% of
  // the context window, so 16k overflows before the first reply. 32k fits the
  // budget on machines with room for the KV cache.
  if (gpuRoom >= 6 || hw.ramGb >= 12) return 32_768;
  return base;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * How many MoE layers to keep on the CPU so the rest fits in VRAM.
 * Returns 0 for dense models, unified memory, or models that already fit.
 */
export function planMoeOffload(model: LocalModelSpec, hw: HardwareProfile): number {
  if (!model.activeParamsB) return 0;
  if (hw.unifiedMemory) return 0;
  const layers = model.moeLayers ?? 48;
  const usableVram = Math.max(0, hw.vramGb * 0.85);
  if (usableVram <= 0) return 0;
  const ratio = 1 - usableVram / Math.max(1, model.downloadSizeGb);
  if (ratio <= 0.05) return 0;
  return Math.max(1, Math.min(layers - 4, Math.round(layers * ratio)));
}

/**
 * Build the llama-server launch plan for a machine + model.
 *
 * The plan is deliberately conservative on memory: context is capped by system
 * RAM (long contexts are KV-cache hungry), and each "tune" step halves context
 * and trims threads before any GPU layer is moved back to the CPU.
 */
export function planLaunch(hw: HardwareProfile, model: LocalModelSpec, input: PlanInput): LaunchPlan {
  const step = Math.max(0, Math.min(3, input.step ?? 0));
  const base = baseContextFor(hw);
  const wanted = Math.min(model.contextTokens, Math.max(base, contextFloorFor(hw, model, base)));
  const ctx = Math.max(MIN_CTX, Math.floor(wanted / 2 ** step));

  const cpuThreads = clamp(hw.cpuCores - 1, 4, 16);
  const threads = Math.max(2, cpuThreads - step * 2);

  const gpuAvailable = hw.vramGb > 0 || hw.unifiedMemory;
  const allLayers = 99;
  const gpuLayers = !gpuAvailable ? 0 : step >= 3 ? Math.floor(allLayers / 4) : allLayers;

  const mmproj = Boolean(model.multimodal && input.mmprojPath);

  const args = [
    '--host',
    '127.0.0.1',
    '--port',
    String(input.port),
    '-m',
    input.modelPath,
    '-c',
    String(ctx),
    '-t',
    String(threads),
    '-ngl',
    String(gpuLayers),
    // Flash attention + q8 KV cache keep a 32k context inside 8 GB VRAM. With f16
    // KV, a 32k Nanbeige context filled the whole card, spilled to shared memory
    // and dropped prompt eval to ~90 tok/s; q8 KV + FA measured ~1650 tok/s and
    // ~2 GB less VRAM.
    ...(gpuAvailable ? ['-fa', 'on', '-ctk', 'q8_0', '-ctv', 'q8_0'] : []),
    // Keep the HTTP layer predictable for OpenAI-compatible clients.
    '--jinja',
    '--no-webui',
    // The provider entry is declared with reasoning:false. Many chat templates
    // (Nanbeige, Qwen3.x) otherwise open a <think> block and return everything in
    // reasoning_content with an empty content field, which looks like an empty
    // answer to OpenAI-compatible clients. Closing the thinking block by default
    // makes the model answer in `content`; templates without this variable ignore it.
    '--chat-template-kwargs',
    '{"enable_thinking":false}',
    // One slot: desktop use is single-conversation; this keeps the KV cache at
    // the requested context size instead of 4x it.
    '--parallel',
    '1',
    // Local bearer token so other local apps cannot drive the model endpoint.
    '--api-key',
    'local',
    '-a',
    model.label,
  ];

  // MoE models (e.g. Qwen4 35B-A3B) can be larger than VRAM. Keep the attention
  // path on the GPU and park the expert layers on the CPU so 24 GB cards still
  // run them (at the cost of system RAM bandwidth).
  const moeOffload = planMoeOffload(model, hw);
  if (moeOffload > 0) {
    args.push('--n-cpu-moe', String(moeOffload));
  }

  if (mmproj) {
    args.push('--mmproj', String(input.mmprojPath));
  }

  return { model, port: input.port, ctx, threads, gpuLayers, mmproj, args, step };
}

export type PerfVerdict = 'ok' | 'tune' | 'downgrade';

export interface PerfSample {
  /** Time to first streamed token, milliseconds. */
  firstTokenMs: number;
  /** Decode throughput, tokens per second. */
  tokensPerSec: number;
  /** Number of measurements collected so far (warmup is ignored). */
  samples: number;
}

/**
 * Decide whether the running model is healthy.
 *
 * - warmup samples (<3) never trigger action
 * - "tune" = downgrade context/threads first (cheap, keeps model quality)
 * - "downgrade" = the model is structurally too big for this machine
 */
export function evaluatePerformance(sample: PerfSample): PerfVerdict {
  if (sample.samples < 3) return 'ok';
  if (sample.tokensPerSec < 3.5 || sample.firstTokenMs > 12_000) return 'downgrade';
  if (sample.tokensPerSec < 7 || sample.firstTokenMs > 5_000) return 'tune';
  return 'ok';
}

/** True when there is no cheaper tuning step left and a smaller model is required. */
export function isTuningExhausted(plan: LaunchPlan): boolean {
  return plan.step >= 3;
}
