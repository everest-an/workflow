import type { HardwareProfile, LocalModelSpec } from './types';

export const LLAMA_CPP_BUILD = 'b13171';
export const LLAMA_CPP_RELEASE_BASE =
  `https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_CPP_BUILD}`;

export type ComputeBackend = 'cuda' | 'vulkan' | 'rocm' | 'metal' | 'cpu';

export interface RuntimeBundle {
  backend: ComputeBackend;
  /** Primary llama-server archive. */
  main: string;
  /** Extra archives that must be unpacked next to it (e.g. CUDA runtime DLLs). */
  extras: string[];
  archive: 'zip' | 'tar.gz';
}

/** Pick the best llama.cpp build for the detected hardware. */
export function selectBackend(hw: HardwareProfile, gpuName?: string | null): ComputeBackend {
  if (hw.platform === 'darwin') return 'metal';
  const name = (gpuName ?? hw.gpuName ?? '').toLowerCase();
  const hasNvidia = name.includes('nvidia') || name.includes('geforce') || name.includes('quadro') || name.includes('rtx');
  if (hasNvidia) return 'cuda';
  if (hw.platform === 'linux' && (name.includes('amd') || name.includes('radeon'))) return 'rocm';
  if (name.includes('amd') || name.includes('radeon') || name.includes('intel') || name.includes('arc')) {
    return 'vulkan';
  }
  return hw.vramGb > 0 ? 'vulkan' : 'cpu';
}

/**
 * Map platform/arch/backend to llama.cpp release assets.
 * Asset naming is pinned to LLAMA_CPP_BUILD and covered by unit tests.
 */
export function resolveRuntime(hw: HardwareProfile, backend: ComputeBackend): RuntimeBundle {
  const b = LLAMA_CPP_BUILD;
  const isWin = hw.platform === 'win32';
  const isMac = hw.platform === 'darwin';
  const arm = hw.arch === 'arm64';

  if (isMac) {
    return {
      backend: 'metal',
      main: `llama-${b}-bin-macos-${arm ? 'arm64' : 'x64'}.tar.gz`,
      extras: [],
      archive: 'tar.gz',
    };
  }

  if (isWin) {
    const suffix = arm ? 'arm64' : 'x64';
    if (backend === 'cuda' && !arm) {
      // Blackwell (sm_100/sm_120, RTX 50xx) needs the CUDA 13.5 build; the 12.4
      // build only ships kernels up to sm_89 and falls back to slow PTX JIT.
      const modern = (hw.computeCap ?? 0) >= 10;
      const cuda = modern ? '13.5' : '12.4';
      return {
        backend,
        main: `llama-${b}-bin-win-cuda-${cuda}-x64.zip`,
        extras: [`cudart-llama-bin-win-cuda-${cuda}-x64.zip`],
        archive: 'zip',
      };
    }
    if (backend === 'vulkan') {
      return {
        backend,
        main: `llama-${b}-bin-win-vulkan-${suffix}.zip`,
        extras: [],
        archive: 'zip',
      };
    }
    return {
      backend: 'cpu',
      main: `llama-${b}-bin-win-cpu-${suffix}.zip`,
      extras: [],
      archive: 'zip',
    };
  }

  // linux
  const suffix = arm ? 'arm64' : 'x64';
  if (backend === 'cuda' && !arm) {
    const modern = (hw.computeCap ?? 0) >= 10;
    const cuda = modern ? '13.5' : '12.8';
    return {
      backend,
      main: `llama-${b}-bin-ubuntu-cuda-${cuda}-x64.tar.gz`,
      extras: [`cudart-llama-${b}-bin-ubuntu-cuda-${cuda}-x64.tar.gz`],
      archive: 'tar.gz',
    };
  }
  if (backend === 'rocm' && !arm) {
    return {
      backend,
      main: `llama-${b}-bin-ubuntu-rocm-10.0-x64.tar.gz`,
      extras: [],
      archive: 'tar.gz',
    };
  }
  if (backend === 'vulkan') {
    return {
      backend,
      main: `llama-${b}-bin-ubuntu-vulkan-${suffix}.tar.gz`,
      extras: [],
      archive: 'tar.gz',
    };
  }
  return {
    backend: 'cpu',
    main: `llama-${b}-bin-ubuntu-${suffix}.tar.gz`,
    extras: [],
    archive: 'tar.gz',
  };
}

export function assetUrl(asset: string): string {
  return `${LLAMA_CPP_RELEASE_BASE}/${asset}`;
}

export function serverBinaryName(platform: HardwareProfile['platform']): string {
  return platform === 'win32' ? 'llama-server.exe' : 'llama-server';
}

/** Hugging Face GGUF URL for a catalog entry. */
export function modelUrl(spec: LocalModelSpec, file = spec.ggufFile): string {
  return `https://huggingface.co/${spec.hfRepo}/resolve/main/${file}`;
}
