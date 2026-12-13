import { execFileSync } from 'node:child_process';
import os from 'node:os';
import type { HardwareProfile } from './types';

export interface NvidiaGpuInfo {
  mib: number;
  name: string;
  computeCap?: number;
}

/**
 * Parse `nvidia-smi --query-gpu=memory.total,name[,compute_cap] --format=csv,noheader,nounits`.
 * GPU names may contain commas, so the compute capability is only read when it
 * is the trailing numeric field.
 */
export function parseNvidiaSmiGpu(line: string | null | undefined): NvidiaGpuInfo | null {
  if (!line) return null;
  const parts = line.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const mib = parseInt(parts[0], 10);
  if (!Number.isFinite(mib) || mib <= 0) return null;
  let computeCap: number | undefined;
  const last = parts[parts.length - 1];
  if (parts.length >= 3 && /^\d+(\.\d+)?$/.test(last)) {
    computeCap = parseFloat(last);
    parts.pop();
  }
  return { mib, name: parts.slice(1).join(', ').trim() || 'NVIDIA GPU', computeCap };
}

function queryNvidia(exec: (file: string, args: string[]) => string | null): NvidiaGpuInfo | null {
  const withCap = parseNvidiaSmiGpu(
    exec('nvidia-smi', ['--query-gpu=memory.total,name,compute_cap', '--format=csv,noheader,nounits']),
  );
  if (withCap) return withCap;
  // Older drivers do not know compute_cap.
  return parseNvidiaSmiGpu(
    exec('nvidia-smi', ['--query-gpu=memory.total,name', '--format=csv,noheader,nounits']),
  );
}

const GB = 1024 ** 3;

/** First numeric value from `nvidia-smi --query-gpu=memory.total ...` (MiB). */
export function parseNvidiaSmiMiB(output: string | null | undefined): number {
  if (!output) return 0;
  const match = output.match(/(\d{2,6})/);
  if (!match) return 0;
  return parseInt(match[1], 10);
}

export interface AdapterInfo {
  name: string;
  vramGb: number;
}

/**
 * Parse `wmic path win32_VideoController get name,AdapterRAM /format:csv`.
 * AdapterRAM is a 32-bit field and caps at 4 GB for many drivers, so it is
 * only used as a hint when nvidia-smi is unavailable.
 */
export function parseWmicAdapters(output: string | null | undefined): AdapterInfo[] {
  if (!output) return [];
  const adapters: AdapterInfo[] = [];
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^Node,/i.test(line) || /AdapterRAM/i.test(line)) continue;
    const parts = line.split(',');
    if (parts.length < 3) continue;
    const bytes = parseInt(parts[1], 10);
    const name = parts.slice(2).join(',').trim();
    if (!name) continue;
    adapters.push({ name, vramGb: Number.isFinite(bytes) ? bytes / GB : 0 });
  }
  return adapters;
}

const INTEGRATED_GPU_HINTS = [
  'intel',
  'uhd graphics',
  'hd graphics',
  'iris',
  'radeon graphics',
  'vega',
  'apple',
  'microsoft basic',
];

export function isIntegratedGpu(name: string | null | undefined): boolean {
  if (!name) return true;
  const lower = name.toLowerCase();
  return INTEGRATED_GPU_HINTS.some((hint) => lower.includes(hint));
}

function tryExec(file: string, args: string[], timeout = 4000): string | null {
  try {
    return execFileSync(file, args, { encoding: 'utf8', timeout, windowsHide: true }).trim();
  } catch {
    return null;
  }
}

export interface HardwareDeps {
  platform?: NodeJS.Platform;
  arch?: string;
  totalMemBytes?: number;
  cpuCores?: number;
  exec?: (file: string, args: string[]) => string | null;
}

/** Detect the machine's GPU/RAM budget without throwing on unsupported systems. */
export function detectHardware(deps: HardwareDeps = {}): HardwareProfile {
  const platform = (deps.platform ?? process.platform) as HardwareProfile['platform'];
  const arch = deps.arch ?? process.arch;
  const totalMem = deps.totalMemBytes ?? os.totalmem();
  const ramGb = Math.max(1, Math.round((totalMem / GB) * 10) / 10);
  const cpuCores = deps.cpuCores ?? os.cpus().length;
  const exec = deps.exec ?? tryExec;

  if (platform === 'darwin') {
    const unifiedMemory = arch === 'arm64';
    let gpuName: string | null = unifiedMemory ? 'Apple Silicon (unified)' : null;
    if (!unifiedMemory) {
      const out = exec('system_profiler', ['SPDisplaysDataType']);
      const match = out?.match(/Chipset Model:\s*(.+)/);
      gpuName = match ? match[1].trim() : gpuName;
    }
    return {
      platform,
      arch,
      ramGb,
      // Apple Silicon has no dedicated VRAM; the selector treats it as unified.
      vramGb: unifiedMemory ? ramGb : 0,
      gpuName,
      unifiedMemory,
      cpuCores,
    };
  }

  if (platform === 'win32') {
    const gpu = queryNvidia(exec);
    if (gpu) {
      return {
        platform,
        arch,
        ramGb,
        vramGb: Math.round((gpu.mib / 1024) * 10) / 10,
        gpuName: gpu.name,
        computeCap: gpu.computeCap,
        unifiedMemory: false,
        cpuCores,
      };
    }
    const csv = exec('wmic', ['path', 'win32_VideoController', 'get', 'name,AdapterRAM', '/format:csv']);
    const adapters = parseWmicAdapters(csv);
    const discrete = adapters.find((a) => !isIntegratedGpu(a.name) && a.vramGb >= 1);
    return {
      platform,
      arch,
      ramGb,
      vramGb: discrete ? Math.round(discrete.vramGb * 10) / 10 : 0,
      gpuName: discrete?.name ?? adapters[0]?.name ?? null,
      unifiedMemory: false,
      cpuCores,
    };
  }

  // linux
  const gpu = queryNvidia(exec);
  if (gpu) {
    return {
      platform,
      arch,
      ramGb,
      vramGb: Math.round((gpu.mib / 1024) * 10) / 10,
      gpuName: gpu.name,
      computeCap: gpu.computeCap,
      unifiedMemory: false,
      cpuCores,
    };
  }
  return { platform, arch, ramGb, vramGb: 0, gpuName: null, unifiedMemory: false, cpuCores };
}
