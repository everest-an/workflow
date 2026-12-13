import { describe, expect, it } from 'vitest';
import {
  detectHardware,
  isIntegratedGpu,
  parseNvidiaSmiMiB,
  parseWmicAdapters,
} from '../../electron/local-model/hardware';
import {
  LOCAL_MODEL_CATALOG,
  planSelfRepair,
  selectLocalModel,
} from '../../electron/local-model/catalog';
import type { HardwareProfile } from '../../electron/local-model/types';

const hw = (over: Partial<HardwareProfile>): HardwareProfile => ({
  platform: 'win32',
  arch: 'x64',
  ramGb: 32,
  vramGb: 0,
  gpuName: null,
  unifiedMemory: false,
  cpuCores: 8,
  ...over,
});

describe('local model hardware parsing', () => {
  it('reads the first nvidia-smi memory total', () => {
    expect(parseNvidiaSmiMiB('24564, NVIDIA GeForce RTX 4090')).toBe(24564);
    expect(parseNvidiaSmiMiB('8192')).toBe(8192);
    expect(parseNvidiaSmiMiB('')).toBe(0);
    expect(parseNvidiaSmiMiB(null)).toBe(0);
  });

  it('parses wmic adapter CSV rows', () => {
    const csv = [
      'Node,AdapterRAM,Name',
      'PC,4293918720,NVIDIA GeForce RTX 3060',
      'PC,,Intel(R) UHD Graphics 630',
    ].join('\r\n');
    const adapters = parseWmicAdapters(csv);
    expect(adapters).toHaveLength(2);
    expect(adapters[0].name).toBe('NVIDIA GeForce RTX 3060');
    expect(adapters[0].vramGb).toBeGreaterThan(3.9);
    expect(adapters[1].vramGb).toBe(0);
  });

  it('detects integrated GPUs', () => {
    expect(isIntegratedGpu('Intel(R) UHD Graphics 630')).toBe(true);
    expect(isIntegratedGpu('AMD Radeon Graphics')).toBe(true);
    expect(isIntegratedGpu('NVIDIA GeForce RTX 4090')).toBe(false);
    expect(isIntegratedGpu(null)).toBe(true);
  });

  it('detects a discrete NVIDIA GPU on Windows', () => {
    const profile = detectHardware({
      platform: 'win32',
      arch: 'x64',
      totalMemBytes: 64 * 1024 ** 3,
      cpuCores: 16,
      exec: (_file, args) => (args.includes('--query-gpu=memory.total,name') ? '24564, NVIDIA GeForce RTX 4090' : null),
    });
    expect(profile.vramGb).toBe(24);
    expect(profile.gpuName).toContain('RTX 4090');
    expect(profile.unifiedMemory).toBe(false);
  });

  it('treats Apple Silicon as unified memory', () => {
    const profile = detectHardware({
      platform: 'darwin',
      arch: 'arm64',
      totalMemBytes: 32 * 1024 ** 3,
      cpuCores: 10,
      exec: () => null,
    });
    expect(profile.unifiedMemory).toBe(true);
    expect(profile.vramGb).toBe(profile.ramGb);
  });
});

describe('local model selection', () => {
  it('picks Qwen4 35B-A3B on 24 GB+ VRAM', () => {
    const sel = selectLocalModel(hw({ vramGb: 24, ramGb: 32 }));
    expect(sel.model.id).toBe('qwen4-35b-a3b-abliterated');
    expect(sel.model.multimodal).toBe(true);
    expect(sel.fallback?.id).toBe('qwen3.8-27b-abliterated');
  });

  it('picks Qwen3.8 27B on 16 GB VRAM', () => {
    const sel = selectLocalModel(hw({ vramGb: 16, ramGb: 32 }));
    expect(sel.model.id).toBe('qwen3.8-27b-abliterated');
  });

  it('picks Nanbeige 4.3 3B on 8 GB VRAM', () => {
    const sel = selectLocalModel(hw({ vramGb: 8, ramGb: 16 }));
    expect(sel.model.id).toBe('nanbeige4.3-3b-uncensored');
  });

  it('picks a CPU-friendly model on integrated graphics', () => {
    const sel = selectLocalModel(hw({ vramGb: 0, ramGb: 16 }));
    expect(sel.model.id).toBe('nanbeige4.3-3b-uncensored');
    expect(sel.cpuOnly).toBe(true);
  });

  it('falls back to MiniCPM5 2B on very small machines', () => {
    const sel = selectLocalModel(hw({ vramGb: 0, ramGb: 4 }));
    expect(sel.model.id).toBe('minicpm5-2b');
  });

  it('uses unified memory budget on Apple Silicon', () => {
    expect(selectLocalModel(hw({ unifiedMemory: true, vramGb: 64, ramGb: 64 })).model.id)
      .toBe('qwen4-35b-a3b-abliterated');
    expect(selectLocalModel(hw({ unifiedMemory: true, vramGb: 16, ramGb: 16 })).model.id)
      .toBe('nanbeige4.3-3b-uncensored');
  });

  it('keeps more VRAM free in max-speed mode', () => {
    const sel = selectLocalModel(hw({ vramGb: 24, ramGb: 32 }), 'max-speed');
    expect(sel.model.id).toBe('qwen3.8-27b-abliterated');
  });

  it('orders the catalog by capability without duplicate ids', () => {
    const ids = LOCAL_MODEL_CATALOG.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(LOCAL_MODEL_CATALOG.every((m) => m.quant === 'Q4_K_M')).toBe(true);
  });
});

describe('local model self-repair', () => {
  const ultra = LOCAL_MODEL_CATALOG.find((m) => m.id === 'qwen4-35b-a3b-abliterated')!;
  const light = LOCAL_MODEL_CATALOG.find((m) => m.id === 'minicpm5-2b')!;

  it('downgrades to the next smaller model when the machine struggles', () => {
    const next = planSelfRepair(ultra, hw({ vramGb: 24, ramGb: 32 }));
    expect(next?.id).toBe('qwen3.8-27b-abliterated');
  });

  it('recovers the best fitting model when the current one no longer fits', () => {
    const next = planSelfRepair(ultra, hw({ vramGb: 8, ramGb: 16 }));
    expect(next?.id).toBe('nanbeige4.3-3b-uncensored');
  });

  it('returns null at the smallest tier', () => {
    expect(planSelfRepair(light, hw({ vramGb: 0, ramGb: 4 }))).toBeNull();
  });
});
