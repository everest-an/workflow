/**
 * Local model tier definitions for WorkFlow.
 *
 * WorkFlow ships a local, unlimited, open-weight model so a customer can chat
 * out of the box without any API key. The catalog is ordered by capability;
 * `selectLocalModel()` picks the largest tier the machine can actually run
 * smoothly, and the runtime can move down a tier when a machine struggles.
 */

export type Quant = 'Q4_K_M' | 'Q5_K_M' | 'Q8_0';

export interface HardwareProfile {
  platform: 'win32' | 'darwin' | 'linux';
  arch: string;
  /** Total physical RAM in GB. */
  ramGb: number;
  /** Dedicated GPU VRAM in GB; 0 when unknown or integrated. */
  vramGb: number;
  gpuName: string | null;
  /** NVIDIA compute capability (e.g. 8.9, 12.0); undefined when unknown. */
  computeCap?: number;
  /** Apple Silicon / unified memory where CPU and GPU share one pool. */
  unifiedMemory: boolean;
  cpuCores: number;
}

export interface LocalModelSpec {
  id: string;
  label: string;
  family: string;
  /** Total parameters in billions. */
  paramsB: number;
  /** Active parameters for MoE models (undefined for dense). */
  activeParamsB?: number;
  /** Number of MoE layers, used to split experts onto the CPU when weights exceed VRAM. */
  moeLayers?: number;
  quant: Quant;
  contextTokens: number;
  multimodal: boolean;
  /** Community post-processed build (abliterated / uncensored). */
  uncensored: boolean;
  /** Approximate download size on disk, in GB. */
  downloadSizeGb: number;
  /** Minimum dedicated VRAM to run this tier smoothly, in GB. */
  minVramGb: number;
  /** Minimum system RAM (weights are also mapped through RAM), in GB. */
  minRamGb: number;
  /** Usable on CPU-only machines (small enough to stay interactive). */
  cpuFriendly: boolean;
  /** Hugging Face repo hosting the GGUF build. */
  hfRepo: string;
  ggufFile: string;
  /** Vision projector for multimodal builds. */
  mmprojFile?: string;
  license: string;
  /** Capability tier, highest first. */
  tier: 'ultra' | 'high' | 'mid' | 'entry' | 'light';
  summary: string;
  strengths: string[];
  weaknesses: string[];
}

export interface LocalModelSelection {
  model: LocalModelSpec;
  reason: string;
  /** Largest model that fits but is smaller than the chosen one. */
  fallback: LocalModelSpec | null;
  /** True when the choice came from the CPU-only path. */
  cpuOnly: boolean;
}

export type SelectionMode = 'balanced' | 'max-quality' | 'max-speed';
