import { describe, expect, it } from 'vitest';
import {
  detectHardware,
  isIntegratedGpu,
  parseNvidiaSmiMiB,
  parseNvidiaSmiGpu,
  parseWmicAdapters,
} from '../../electron/local-model/hardware';
import {
  LOCAL_MODEL_CATALOG,
  planSelfRepair,
  selectLocalModel,
} from '../../electron/local-model/catalog';
import type { HardwareProfile } from '../../electron/local-model/types';
import { evaluatePerformance, planLaunch, planMoeOffload } from '../../electron/local-model/tuner';
import {
  LLAMA_CPP_BUILD,
  assetUrl,
  modelUrl,
  resolveRuntime,
  selectBackend,
  serverBinaryName,
} from '../../electron/local-model/runtime-assets';
import {
  LOCAL_PROVIDER_KEY,
  buildLocalProviderEntry,
} from '../../electron/local-model/provider';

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
    expect(parseNvidiaSmiMiB('') ).toBe(0);
    expect(parseNvidiaSmiMiB(null)).toBe(0);
  });
  it('reads compute capability and keeps comma-containing GPU names', () => {
    const info = parseNvidiaSmiGpu('8151, NVIDIA GeForce RTX 5060 Laptop GPU, 12.0');
    expect(info?.mib).toBe(8151);
    expect(info?.name).toBe('NVIDIA GeForce RTX 5060 Laptop GPU');
    expect(info?.computeCap).toBe(12);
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
  it('picks Qwen4 35B-A3B on 24 GB+ VRAM with enough RAM', () => {
    const sel = selectLocalModel(hw({ vramGb: 24, ramGb: 64 }));
    expect(sel.model.id).toBe('qwen4-35b-a3b-abliterated');
    expect(sel.model.multimodal).toBe(true);
    expect(sel.fallback?.id).toBe('qwen3.8-27b-abliterated');
  });

  it('falls back to 27B when a 24 GB card has too little RAM for the MoE build', () => {
    const sel = selectLocalModel(hw({ vramGb: 24, ramGb: 32 }));
    expect(sel.model.id).toBe('qwen3.8-27b-abliterated');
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

describe('local model launch planning', () => {
  const ultra = LOCAL_MODEL_CATALOG.find((m) => m.id === 'qwen4-35b-a3b-abliterated')!;
  const nanbeige = LOCAL_MODEL_CATALOG.find((m) => m.id === 'nanbeige4.3-3b-uncensored')!;

  it('sizes context and threads from the machine', () => {
    const plan = planLaunch(hw({ vramGb: 24, ramGb: 32, cpuCores: 16 }), ultra, {
      port: 47801,
      modelPath: '/models/ultra.gguf',
    });
    expect(plan.ctx).toBe(32_768);
    expect(plan.threads).toBe(15);
    expect(plan.gpuLayers).toBe(99);
    expect(plan.args).toContain('-ngl');
    expect(plan.args).toContain('--jinja');
    expect(plan.args).toContain('--no-webui');
  });

  it('splits MoE experts onto the CPU when weights exceed VRAM', () => {
    const plan = planLaunch(hw({ vramGb: 24, ramGb: 64, cpuCores: 16 }), ultra, {
      port: 47803,
      modelPath: 'ultra.gguf',
    });
    const index = plan.args.indexOf('--n-cpu-moe');
    expect(index).toBeGreaterThan(-1);
    expect(Number(plan.args[index + 1])).toBeGreaterThan(5);
    expect(planMoeOffload(ultra, hw({ vramGb: 24, ramGb: 64 }))).toBeGreaterThan(5);
  });

  it('halves context and trims threads on each tuning step', () => {
    const plan = planLaunch(hw({ vramGb: 24, ramGb: 32, cpuCores: 16 }), ultra, {
      port: 47801,
      modelPath: 'm.gguf',
      step: 1,
    });
    expect(plan.ctx).toBe(16_384);
    expect(plan.threads).toBe(13);
    expect(plan.step).toBe(1);
  });

  it('keeps everything on the CPU when there is no GPU', () => {
    const plan = planLaunch(hw({ vramGb: 0, ramGb: 16, cpuCores: 8 }), nanbeige, {
      port: 47802,
      modelPath: 'n.gguf',
    });
    expect(plan.gpuLayers).toBe(0);
    expect(plan.ctx).toBe(32_768);
  });

  it('gives light models a context large enough for OpenClaw agent prompts', () => {
    const plan = planLaunch(hw({ vramGb: 8, ramGb: 15.4, cpuCores: 20 }), nanbeige, {
      port: 47804,
      modelPath: 'n.gguf',
    });
    expect(plan.ctx).toBe(32_768);
    expect(plan.args.join(' ')).toContain('--chat-template-kwargs');
    expect(plan.args.join(' ')).toContain('enable_thinking');
    expect(plan.args).toContain('-fa');
    expect(plan.args).toContain('q8_0');
  });

  it('passes the vision projector for multimodal builds', () => {
    const plan = planLaunch(hw({ vramGb: 24, ramGb: 32 }), ultra, {
      port: 47801,
      modelPath: 'm.gguf',
      mmprojPath: 'mmproj.gguf',
    });
    expect(plan.mmproj).toBe(true);
    expect(plan.args).toContain('--mmproj');
  });
});

describe('local model performance policy', () => {
  it('ignores warmup samples', () => {
    expect(evaluatePerformance({ samples: 2, tokensPerSec: 1, firstTokenMs: 20000 })).toBe('ok');
  });

  it('tunes before downgrading', () => {
    expect(evaluatePerformance({ samples: 5, tokensPerSec: 5, firstTokenMs: 3000 })).toBe('tune');
    expect(evaluatePerformance({ samples: 5, tokensPerSec: 2, firstTokenMs: 3000 })).toBe('downgrade');
    expect(evaluatePerformance({ samples: 5, tokensPerSec: 12, firstTokenMs: 1200 })).toBe('ok');
  });
});

describe('llama.cpp runtime assets', () => {
  it('selects a backend from the GPU vendor', () => {
    expect(selectBackend(hw({ platform: 'win32', gpuName: 'NVIDIA GeForce RTX 4090', vramGb: 24 }))).toBe('cuda');
    expect(selectBackend(hw({ platform: 'win32', gpuName: 'AMD Radeon RX 7900', vramGb: 16 }))).toBe('vulkan');
    expect(selectBackend(hw({ platform: 'darwin', arch: 'arm64', unifiedMemory: true }))).toBe('metal');
    expect(selectBackend(hw({ platform: 'linux', gpuName: null, vramGb: 0 }))).toBe('cpu');
  });

  it('maps Windows CUDA to a main archive plus CUDA runtime DLLs', () => {
    const bundle = resolveRuntime(hw({ platform: 'win32', arch: 'x64' }), 'cuda');
    expect(bundle.main).toBe(`llama-${LLAMA_CPP_BUILD}-bin-win-cuda-12.4-x64.zip`);
    expect(bundle.extras).toEqual(['cudart-llama-bin-win-cuda-12.4-x64.zip']);
    expect(bundle.archive).toBe('zip');
  });

  it('uses the CUDA 13.5 build for Blackwell GPUs (RTX 50xx, sm_120)', () => {
    const bundle = resolveRuntime(hw({ platform: 'win32', arch: 'x64', computeCap: 12 }), 'cuda');
    expect(bundle.main).toBe(`llama-${LLAMA_CPP_BUILD}-bin-win-cuda-13.5-x64.zip`);
    expect(bundle.extras).toEqual(['cudart-llama-bin-win-cuda-13.5-x64.zip']);
  });

  it('maps macOS and Linux to tarballs', () => {
    expect(resolveRuntime(hw({ platform: 'darwin', arch: 'arm64' }), 'metal').main)
      .toBe(`llama-${LLAMA_CPP_BUILD}-bin-macos-arm64.tar.gz`);
    expect(resolveRuntime(hw({ platform: 'linux', arch: 'x64' }), 'cpu').main)
      .toBe(`llama-${LLAMA_CPP_BUILD}-bin-ubuntu-x64.tar.gz`);
    expect(resolveRuntime(hw({ platform: 'win32', arch: 'arm64' }), 'vulkan').main)
      .toBe(`llama-${LLAMA_CPP_BUILD}-bin-win-vulkan-arm64.zip`);
  });

  it('builds release and model URLs', () => {
    expect(assetUrl('x.zip')).toContain(`/${LLAMA_CPP_BUILD}/x.zip`);
    expect(modelUrl(LOCAL_MODEL_CATALOG[0])).toContain('huggingface.co/mradermacher/Qwen4-35B-A3B-abliterated-GGUF');
    expect(serverBinaryName('win32')).toBe('llama-server.exe');
    expect(serverBinaryName('linux')).toBe('llama-server');
  });
});

describe('local provider config', () => {
  it('writes an OpenAI-compatible provider with vision input', () => {
    const ultra = LOCAL_MODEL_CATALOG[0];
    const entry = buildLocalProviderEntry(47801, ultra, 32768);
    expect(LOCAL_PROVIDER_KEY).toBe('workflow-local');
    expect(entry.baseUrl).toBe('http://127.0.0.1:47801/v1');
    expect(entry.api).toBe('openai-completions');
    expect(entry.apiKey).toBe('local');
    expect(entry.models[0].contextWindow).toBe(32768);
    expect(entry.models[0].input).toEqual(['text', 'image']);
  });
});
