/**
 * Shared app config store — persists to localStorage + syncs to openclaw.json via IPC
 */

import { useSyncExternalStore, useCallback, useEffect, useRef, useState } from 'react';

const STORAGE_KEY = 'awareness-claw-config';

const DEFAULT_ALLOWED_TOOLS = [
  'exec',
  'awareness_init',
  'awareness_recall',
  'awareness_lookup',
  'awareness_record',
  'awareness_get_agent_prompt',
];

export interface ProviderStoredModel {
  id: string;
  label?: string;
  name?: string;
  reasoning?: boolean;
  contextWindow?: number;
  maxTokens?: number;
  input?: string[];
}

export interface ProviderProfile {
  apiKey: string;
  baseUrl: string;
  apiType?: string;
  models: ProviderStoredModel[];
  name?: string;
  emoji?: string;
  tag?: string;
  desc?: string;
  needsKey?: boolean;
  lastSyncedAt?: string;
}

export interface AppConfig {
  // Model
  providerKey: string;
  modelId: string;
  apiKey: string;
  baseUrl: string;
  providerProfiles: Record<string, ProviderProfile>;
  // Memory (autoRecall defaults OFF: local workspace markdown — AGENTS.md,
  // MEMORY.md, memory/YYYY-MM-DD.md — is injected by OpenClaw for free, while
  // cloud auto-recall adds 7–12s of network latency to every message)
  autoRecall: boolean;
  autoCapture: boolean;
  recallLimit: number;
  memoryMode: 'local' | 'cloud';
  /** 2 = local-markdown-first default (legacy implicit cloud recall already migrated off) */
  memoryRecallVersion?: number;
  // Privacy — which sources are allowed to save to memory (empty = all allowed)
  memoryBlockedSources: string[];
  // Token optimization
  thinkingLevel: 'off' | 'minimal' | 'low' | 'medium' | 'high';
  // Reasoning display — controls whether the model's thinking process is shown to the user
  reasoningDisplay: 'off' | 'on' | 'stream';
  // Appearance
  language: string;
  theme: 'dark' | 'light' | 'system';
  // System
  autoUpdate: boolean;
  autoStart: boolean;
  // Onboarding
  bootstrapCompleted: boolean;
  // Agent selection
  selectedAgentId: string;
}

const DEFAULT_CONFIG: AppConfig = {
  providerKey: '',
  modelId: '',
  apiKey: '',
  baseUrl: '',
  providerProfiles: {},
  autoRecall: false,
  autoCapture: true,
  recallLimit: 8,
  memoryMode: 'local',
  memoryRecallVersion: 2,
  memoryBlockedSources: [],
  thinkingLevel: 'low',
  reasoningDisplay: 'on',
  language: 'zh',
  theme: 'dark',
  autoUpdate: true,
  autoStart: false,
  bootstrapCompleted: false,
  selectedAgentId: 'main',
};

function normalizeStoredModels(models: unknown): ProviderStoredModel[] {
  if (!Array.isArray(models)) return [];
  return models
    .filter((item): item is Record<string, any> => !!item && typeof item === 'object' && typeof item.id === 'string')
    .map((item) => ({
      id: item.id,
      ...(typeof item.label === 'string' ? { label: item.label } : {}),
      ...(typeof item.name === 'string' ? { name: item.name } : {}),
      ...(typeof item.reasoning === 'boolean' ? { reasoning: item.reasoning } : {}),
      ...(typeof item.contextWindow === 'number' ? { contextWindow: item.contextWindow } : {}),
      ...(typeof item.maxTokens === 'number' ? { maxTokens: item.maxTokens } : {}),
      ...(Array.isArray(item.input) ? { input: item.input.filter((value: unknown): value is string => typeof value === 'string') } : {}),
    }));
}

function normalizeProviderProfiles(profiles: unknown): Record<string, ProviderProfile> {
  if (!profiles || typeof profiles !== 'object') return {};

  const normalized: Record<string, ProviderProfile> = {};
  for (const [key, value] of Object.entries(profiles as Record<string, any>)) {
    if (!value || typeof value !== 'object') continue;
    normalized[key] = {
      apiKey: typeof value.apiKey === 'string' ? value.apiKey : '',
      baseUrl: typeof value.baseUrl === 'string' ? value.baseUrl : '',
      ...(typeof value.apiType === 'string' ? { apiType: value.apiType } : {}),
      models: normalizeStoredModels(value.models),
      ...(typeof value.name === 'string' ? { name: value.name } : {}),
      ...(typeof value.emoji === 'string' ? { emoji: value.emoji } : {}),
      ...(typeof value.tag === 'string' ? { tag: value.tag } : {}),
      ...(typeof value.desc === 'string' ? { desc: value.desc } : {}),
      ...(typeof value.needsKey === 'boolean' ? { needsKey: value.needsKey } : {}),
      ...(typeof value.lastSyncedAt === 'string' ? { lastSyncedAt: value.lastSyncedAt } : {}),
    };
  }
  return normalized;
}

// Migrate legacy provider keys to OpenClaw-aligned keys (one-time, idempotent)
const LEGACY_KEY_MAP: Record<string, string> = {
  'qwen-portal': 'qwen',
  'zhipu': 'zai',
  'alibaba': 'qwen',
};

function migrateProviderKeys(profiles: Record<string, ProviderProfile>, activeKey: string): { profiles: Record<string, ProviderProfile>; activeKey: string } {
  const migrated = { ...profiles };
  let newActiveKey = activeKey;
  for (const [oldKey, newKey] of Object.entries(LEGACY_KEY_MAP)) {
    if (migrated[oldKey]) {
      if (!migrated[newKey]) {
        migrated[newKey] = migrated[oldKey];
      }
      delete migrated[oldKey];
      if (newActiveKey === oldKey) newActiveKey = newKey;
    }
  }
  return { profiles: migrated, activeKey: newActiveKey };
}

function normalizeConfig(raw: Partial<AppConfig>): AppConfig {
  const rawProfiles = normalizeProviderProfiles(raw.providerProfiles);
  const { profiles: migratedProfiles, activeKey: migratedProviderKey } = migrateProviderKeys(
    rawProfiles,
    raw.providerKey || DEFAULT_CONFIG.providerKey,
  );

  const recallVersion = raw.memoryRecallVersion === 2 ? 2 : 1;
  const next: AppConfig = {
    ...DEFAULT_CONFIG,
    ...raw,
    providerKey: LEGACY_KEY_MAP[raw.providerKey || ''] || raw.providerKey || DEFAULT_CONFIG.providerKey,
    providerProfiles: migratedProfiles,
    // Older installs implicitly had cloud auto-recall on (7–12s per message).
    // Switch them to the local-markdown default once; an explicit toggle in
    // Settings (writing version 2) is respected from then on.
    autoRecall: recallVersion < 2 ? false : Boolean(raw.autoRecall ?? DEFAULT_CONFIG.autoRecall),
    memoryRecallVersion: 2,
  };

  if (next.providerKey) {
    const existing = next.providerProfiles[next.providerKey] || {
      apiKey: '',
      baseUrl: '',
      models: [],
    };

    const activeProfile: ProviderProfile = {
      ...existing,
      // For the active provider, keep providerProfiles as source-of-truth.
      // This avoids stale top-level fields overriding freshly saved profile values.
      apiKey: existing.apiKey || next.apiKey || '',
      baseUrl: existing.baseUrl || next.baseUrl || '',
      models: existing.models || [],
      ...(existing.apiType ? { apiType: existing.apiType } : {}),
      ...(existing.name ? { name: existing.name } : {}),
      ...(existing.emoji ? { emoji: existing.emoji } : {}),
      ...(existing.tag ? { tag: existing.tag } : {}),
      ...(existing.desc ? { desc: existing.desc } : {}),
      ...(typeof existing.needsKey === 'boolean' ? { needsKey: existing.needsKey } : {}),
      ...(existing.lastSyncedAt ? { lastSyncedAt: existing.lastSyncedAt } : {}),
    };

    next.providerProfiles[next.providerKey] = activeProfile;
    next.apiKey = activeProfile.apiKey || '';
    next.baseUrl = activeProfile.baseUrl || '';
  }

  return next;
}

export function getProviderProfile(config: AppConfig, providerKey: string): ProviderProfile {
  const existing = config.providerProfiles?.[providerKey] || {
    apiKey: '',
    baseUrl: '',
    models: [],
  };

  if (providerKey && providerKey === config.providerKey) {
    return {
      ...existing,
      // Prefer profile values to avoid regressing to stale top-level fields.
      apiKey: existing.apiKey || config.apiKey || '',
      baseUrl: existing.baseUrl || config.baseUrl || '',
      models: existing.models || [],
    };
  }

  return {
    apiKey: existing.apiKey || '',
    baseUrl: existing.baseUrl || '',
    models: existing.models || [],
    ...(existing.apiType ? { apiType: existing.apiType } : {}),
    ...(existing.name ? { name: existing.name } : {}),
    ...(existing.emoji ? { emoji: existing.emoji } : {}),
    ...(existing.tag ? { tag: existing.tag } : {}),
    ...(existing.desc ? { desc: existing.desc } : {}),
    ...(typeof existing.needsKey === 'boolean' ? { needsKey: existing.needsKey } : {}),
    ...(existing.lastSyncedAt ? { lastSyncedAt: existing.lastSyncedAt } : {}),
  };
}

export function hasProviderCredentials(config: AppConfig, providerKey: string, needsKey: boolean): boolean {
  if (!needsKey) return true;
  return !!getProviderProfile(config, providerKey).apiKey;
}

function mergeProviderProfile(
  config: AppConfig,
  providerKey: string,
  profile: Partial<ProviderProfile>,
): AppConfig {
  const existing = getProviderProfile(config, providerKey);
  return {
    ...config,
    providerProfiles: {
      ...config.providerProfiles,
      [providerKey]: {
        ...existing,
        ...profile,
        models: profile.models ? normalizeStoredModels(profile.models) : existing.models,
      },
    },
  };
}

function getFallbackModels(providerKey: string, providers: ModelProviderDef[]): ProviderStoredModel[] {
  const provider = providers.find((item) => item.key === providerKey);
  return (provider?.models || []).map((model) => ({
    id: model.id,
    label: model.label,
    name: model.label,
    ...(typeof model.reasoning === 'boolean' ? { reasoning: model.reasoning } : {}),
    ...(typeof model.contextWindow === 'number' ? { contextWindow: model.contextWindow } : {}),
    ...(typeof model.maxTokens === 'number' ? { maxTokens: model.maxTokens } : {}),
    ...(Array.isArray(model.input) ? { input: model.input } : {}),
  }));
}

function selectProviderModel(
  config: AppConfig,
  providerKey: string,
  modelId: string,
  providers: ModelProviderDef[],
): AppConfig {
  const provider = providers.find((item) => item.key === providerKey);
  const profile = getProviderProfile(config, providerKey);
  const effectiveModelId = modelId
    || profile.models[0]?.id
    || provider?.models[0]?.id
    || '';

  return {
    ...config,
    providerKey,
    modelId: effectiveModelId,
    apiKey: profile.apiKey || '',
    baseUrl: profile.baseUrl || provider?.baseUrl || '',
  };
}

function saveProviderSelection(
  config: AppConfig,
  input: {
    providerKey: string;
    modelId: string;
    apiKey?: string;
    baseUrl?: string;
    models?: ProviderStoredModel[];
    apiType?: string;
    name?: string;
    needsKey?: boolean;
  },
  providers: ModelProviderDef[],
): AppConfig {
  const provider = providers.find((item) => item.key === input.providerKey);
  const nextProfile: Partial<ProviderProfile> = {
    ...(input.apiKey !== undefined ? { apiKey: input.apiKey } : {}),
    ...(input.baseUrl !== undefined ? { baseUrl: input.baseUrl } : {}),
    ...(input.models ? { models: input.models } : {}),
    ...(input.apiType !== undefined ? { apiType: input.apiType } : provider?.apiType ? { apiType: provider.apiType } : {}),
    ...(input.name ? { name: input.name } : provider ? { name: provider.name } : {}),
    ...(typeof input.needsKey === 'boolean' ? { needsKey: input.needsKey } : provider ? { needsKey: provider.needsKey } : {}),
    lastSyncedAt: new Date().toISOString(),
  };

  const merged = mergeProviderProfile(config, input.providerKey, nextProfile);
  return selectProviderModel(merged, input.providerKey, input.modelId, providers);
}

let cachedConfigRaw: string | null | undefined;
let cachedConfig: AppConfig | null = null;

function loadConfig(): AppConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    // Cache the normalized snapshot by raw string: config broadcasts fan out to
    // every useAppConfig/useDynamicProviders instance, and each used to re-parse
    // localStorage + deep-clone providerProfiles. Now the parse happens once per
    // actual change and every hook receives the same immutable reference.
    if (cachedConfig && raw === cachedConfigRaw) return cachedConfig;
    if (raw) {
      cachedConfig = normalizeConfig(JSON.parse(raw));
      cachedConfigRaw = raw;
      return cachedConfig;
    }
  } catch { /* ignore */ }
  if (!cachedConfig || cachedConfigRaw !== null) {
    cachedConfig = normalizeConfig({});
  }
  cachedConfigRaw = null;
  return cachedConfig;
}

// --- Single shared snapshot -------------------------------------------------
// Every useAppConfig() caller used to keep its own useState copy plus its own
// 'awareness-config-changed' listener. With 21 call sites that meant 21 state
// copies, 21 listeners and 21 loadConfig() runs per change — and, worse, 21
// different object identities, which invalidated every downstream useMemo and
// useEffect keyed on `config`. There is now one module-level snapshot published
// through useSyncExternalStore: a change notifies React once and every consumer
// reads the same reference.

let configListeners = new Set<() => void>();

/**
 * localStorage remains the single source of truth. loadConfig() already caches
 * by raw-string comparison, so this is one getItem + string compare when nothing
 * changed, and returns the exact same object reference — which is precisely the
 * stability useSyncExternalStore requires. Keeping the read here (instead of a
 * separate module-level snapshot) means an external localStorage clear, or a
 * fresh test fixture, is still observed correctly.
 */
function readSharedConfig(): AppConfig {
  return loadConfig();
}

function subscribeConfig(listener: () => void): () => void {
  configListeners.add(listener);
  return () => { configListeners.delete(listener); };
}

/** Publish a new snapshot, warm the module cache, and notify consumers once. */
function publishConfig(next: AppConfig) {
  const raw = JSON.stringify(next);
  cachedConfig = next;
  cachedConfigRaw = raw;
  localStorage.setItem(STORAGE_KEY, raw);
  for (const listener of configListeners) listener();
  // Legacy DOM event kept for non-hook consumers (e.g. useDynamicProviders),
  // which subscribe by event rather than through the React store.
  window.dispatchEvent(new CustomEvent('awareness-config-changed'));
}

/** Sync relevant settings to ~/.openclaw/openclaw.json */
async function syncToOpenClaw(config: AppConfig, providers: ModelProviderDef[]) {
  if (!window.electronAPI) return;
  // The bundled local model runs on a small VRAM/context budget: the coding tool
  // catalog (~20k prompt tokens) and the 7–12s cloud memory auto-recall per turn
  // make simple local chats feel broken. Keep it lean: minimal tools + exec only,
  // and no auto-recall injection (explicit memory capture still works).
  const localSelected = config.providerKey === 'workflow-local' || String(config.modelId || '').startsWith('workflow-local/');

  const openclawConfig: Record<string, any> = {
    gateway: {
      mode: 'local',
      bind: 'loopback',
      port: 18789,
    },
    plugins: {
      allow: ['openclaw-memory', 'browser'],
      slots: {
        memory: 'openclaw-memory',
      },
    },
    tools: {
      profile: localSelected ? 'minimal' : 'coding',
      alsoAllow: localSelected ? ['exec'] : DEFAULT_ALLOWED_TOOLS,
    },
  };

  // Sync memory settings to plugin config (autoRecall, recallLimit, memoryMode)
  openclawConfig.plugins = {
    ...openclawConfig.plugins,
    entries: {
      'openclaw-memory': {
        enabled: true,
        config: {
          autoRecall: localSelected ? false : config.autoRecall,
          autoCapture: config.autoCapture,
          recallLimit: config.recallLimit,
          ...(config.memoryMode === 'local' ? { localUrl: 'http://127.0.0.1:37800' } : {}),
          ...(config.memoryBlockedSources?.length ? { blockedSources: config.memoryBlockedSources } : {}),
        },
      },
      'memory-core': { enabled: false },
      'memory-lancedb': { enabled: false },
    },
  };

  const providerKeys = new Set<string>([
    ...providers.map((provider) => provider.key),
    ...Object.keys(config.providerProfiles || {}),
  ]);

  const syncedProviders: Record<string, any> = {};

  for (const providerKey of providerKeys) {
    const provider = providers.find((item) => item.key === providerKey);
    const profile = getProviderProfile(config, providerKey);
    // OpenClaw schema requires baseUrl to be a non-empty string for every provider entry.
    // Use user-customized value if set, otherwise fall back to the hardcoded default.
    const effectiveBaseUrl = profile.baseUrl || provider?.baseUrl || '';
    const effectiveApiKey = profile.apiKey || '';
    const effectiveModels = (profile.models?.length ? profile.models : getFallbackModels(providerKey, providers))
      .map((model) => ({
        id: model.id,
        name: (model.name || model.label || model.id).split('（')[0].split('(')[0].trim(),
        ...(typeof model.reasoning === 'boolean' ? { reasoning: model.reasoning } : { reasoning: false }),
        ...(typeof model.contextWindow === 'number' ? { contextWindow: model.contextWindow } : {}),
        ...(typeof model.maxTokens === 'number' ? { maxTokens: model.maxTokens } : {}),
        input: Array.isArray(model.input) && model.input.length > 0 ? model.input : ['text'],
      }));

    // Skip providers that have no API key configured — writing empty-key providers
    // pollutes openclaw.json and confuses users (e.g. DeepSeek appearing without a key).
    // Exceptions: ollama (local) and the bundled workflow-local llama-server, whose
    // key is the fixed local bearer token and must survive every model switch.
    const isWorkflowLocal = providerKey === 'workflow-local';
    if (!effectiveApiKey && providerKey !== 'ollama' && !isWorkflowLocal) continue;
    if (!effectiveBaseUrl && effectiveModels.length === 0 && !effectiveApiKey) continue;

    const apiKeyToWrite = effectiveApiKey || (isWorkflowLocal ? 'local' : '');
    const apiTypeToWrite = profile.apiType || provider?.apiType || (isWorkflowLocal ? 'openai-completions' : '');
    syncedProviders[providerKey] = {
      ...(effectiveBaseUrl ? { baseUrl: effectiveBaseUrl } : {}),
      ...(apiKeyToWrite ? { apiKey: apiKeyToWrite } : {}),
      ...(apiTypeToWrite ? { api: apiTypeToWrite } : {}),
      ...(effectiveModels.length > 0 ? { models: effectiveModels } : {}),
    };
  }

  if (config.modelId) {
    const activeProvider = providers.find((item) => item.key === config.providerKey);
    const activeProfile = getProviderProfile(config, config.providerKey);
    const profileModelIds = (activeProfile.models?.length
      ? activeProfile.models
      : getFallbackModels(config.providerKey, providers)
    )
      .map((model) => String(model.id || '').trim())
      .filter(Boolean);

    const selectedModelId = String(config.modelId || '').trim();
    const fallbackModelId = profileModelIds[0] || activeProvider?.models[0]?.id || '';
    const effectiveModelId = selectedModelId || fallbackModelId;
    const normalizedModelId = effectiveModelId.includes('/')
      ? effectiveModelId
      : `${config.providerKey}/${effectiveModelId}`;

    openclawConfig.models = {
      providers: syncedProviders,
    };
    // reasoningDefault is per-agent (not allowed in agents.defaults), so set it on each agent in the list
    const reasoningDefault = config.reasoningDisplay && config.reasoningDisplay !== 'off' ? config.reasoningDisplay : 'on';
    openclawConfig.agents = {
      defaults: {
        model: { primary: normalizedModelId },
        verboseDefault: 'full',
        thinkingDefault: (normalizedModelId.startsWith('workflow-local/') ? 'off' : null) || config.thinkingLevel || 'low',
      },
      list: [
        { id: 'main', reasoningDefault },
      ],
    };
  }

  await window.electronAPI.saveConfig(openclawConfig);
}

// React hook — every instance reads the same module-level snapshot.
export function useAppConfig() {
  const config = useSyncExternalStore(subscribeConfig, readSharedConfig, readSharedConfig);
  const configRef = useRef<AppConfig>(config);
  // Keep the ref current during render so applyConfig never reads a stale value,
  // even if it is invoked from an event handler before effects flush.
  configRef.current = config;

  const applyConfig = useCallback((updater: (prev: AppConfig) => AppConfig): AppConfig => {
    const prev = normalizeConfig(configRef.current);
    const next = updater(prev);
    configRef.current = next;
    publishConfig(next);
    return next;
  }, []);

  const updateConfig = useCallback((partial: Partial<AppConfig>) => {
    return applyConfig((prev) => normalizeConfig({ ...prev, ...partial }));
  }, [applyConfig]);

  const syncConfig = useCallback(async (providers: ModelProviderDef[], nextConfig?: AppConfig) => {
    await syncToOpenClaw(nextConfig || normalizeConfig(configRef.current), providers);
  }, []);

  const selectModel = useCallback((providerKey: string, modelId: string, providers: ModelProviderDef[]) => {
    return applyConfig((prev) => selectProviderModel(prev, providerKey, modelId, providers));
  }, [applyConfig]);

  const saveProviderConfig = useCallback((input: {
    providerKey: string;
    modelId: string;
    apiKey?: string;
    baseUrl?: string;
    models?: ProviderStoredModel[];
    apiType?: string;
    name?: string;
    needsKey?: boolean;
  }, providers: ModelProviderDef[]) => {
    return applyConfig((prev) => saveProviderSelection(prev, input, providers));
  }, [applyConfig]);

  return { config, updateConfig, syncConfig, selectModel, saveProviderConfig };
}

// Model provider definition (shared between Setup and Settings)
export interface ModelProviderDef {
  key: string;
  name: string;
  emoji: string;
  tag: string;
  desc: string;
  baseUrl: string;
  apiType?: string;
  models: {
    id: string;
    label: string;
    reasoning?: boolean;
    contextWindow?: number;
    maxTokens?: number;
    input?: string[];
  }[];
  needsKey: boolean;
}

// UI-only provider catalog — keys match OpenClaw's built-in provider IDs.
// baseUrl is kept ONLY as a placeholder hint for the UI input field.
// syncToOpenClaw() will NOT write baseUrl to openclaw.json unless the user
// explicitly overrides it (OpenClaw auto-resolves built-in endpoints).
export const MODEL_PROVIDERS: ModelProviderDef[] = [
  {
    key: 'qwen', name: '通义千问 Qwen', emoji: '☁️', tag: '🆓 每模型100万免费',
    desc: '阿里云百炼，中文最强，多模态',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: [
      { id: 'qwen3.5-plus', label: 'Qwen 3.5 Plus（推荐）' },
      { id: 'qwen-turbo-latest', label: 'Qwen Turbo（最快最便宜）' },
      { id: 'qwen-plus-latest', label: 'Qwen Plus（均衡）' },
      { id: 'qwen-max-latest', label: 'Qwen Max（最强）' },
      { id: 'qwq-plus', label: 'QwQ Plus（深度推理）' },
      { id: 'qwen-long', label: 'Qwen Long（超长文本）' },
    ],
    needsKey: true,
  },
  {
    key: 'deepseek', name: 'DeepSeek', emoji: '🔬', tag: '🆓 免费额度',
    desc: '免费额度充足，推理能力强',
    baseUrl: 'https://api.deepseek.com/v1',
    models: [
      { id: 'deepseek-chat', label: 'DeepSeek Chat（通用对话）' },
      { id: 'deepseek-reasoner', label: 'DeepSeek Reasoner（深度推理）' },
    ],
    needsKey: true,
  },
  {
    key: 'openai', name: 'OpenAI', emoji: '⚡', tag: '全球最流行',
    desc: 'GPT 系列，需付费',
    baseUrl: 'https://api.openai.com/v1',
    models: [
      { id: 'gpt-5.5', label: 'GPT-5.5（最新最强）' },
      { id: 'gpt-5', label: 'GPT-5（推理旗舰）' },
      { id: 'gpt-5-mini', label: 'GPT-5 Mini（快速推理）' },
      { id: 'gpt-5-nano', label: 'GPT-5 Nano（极速低价）' },
      { id: 'gpt-4.1', label: 'GPT-4.1（百万上下文）' },
      { id: 'gpt-4.1-mini', label: 'GPT-4.1 Mini（高效）' },
      { id: 'gpt-4.1-nano', label: 'GPT-4.1 Nano（最便宜）' },
      { id: 'o3', label: 'o3（最强推理）' },
      { id: 'o4-mini', label: 'o4-mini（推理性价比）' },
    ],
    needsKey: true,
  },
  {
    key: 'anthropic', name: 'Claude', emoji: '🧠', tag: '超强推理',
    desc: 'Anthropic 出品，代码分析最强',
    baseUrl: 'https://api.anthropic.com/v1',
    models: [
      { id: 'claude-opus-4-7', label: 'Claude Opus 4.7（最强）' },
      { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6（推荐）' },
      { id: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5（快速）' },
    ],
    needsKey: true,
  },
  {
    key: 'zai', name: '智谱 AI', emoji: '🇨🇳', tag: '🆓 Flash 免费',
    desc: 'GLM 系列，Flash 模型完全免费',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4/',
    models: [
      { id: 'glm-5.1', label: 'GLM 5.1（最新）' },
      { id: 'glm-4-flash-250414', label: 'GLM-4 Flash（免费）' },
      { id: 'glm-4-plus', label: 'GLM-4 Plus（高性能）' },
    ],
    needsKey: true,
  },
  {
    key: 'moonshot', name: '月之暗面 Kimi', emoji: '🌙', tag: '超长上下文',
    desc: 'Kimi K2.5，256K 上下文',
    baseUrl: 'https://api.moonshot.cn/v1',
    models: [
      { id: 'kimi-k2.5', label: 'Kimi K2.5（最新多模态）' },
      { id: 'moonshot-v1-auto', label: 'Moonshot V1 Auto' },
      { id: 'moonshot-v1-128k', label: 'Moonshot V1 128K' },
    ],
    needsKey: true,
  },
  {
    key: 'xai', name: 'xAI Grok', emoji: '🚀', tag: '推理强',
    desc: 'Grok 系列，推理能力突出',
    baseUrl: 'https://api.x.ai/v1',
    models: [
      { id: 'grok-4', label: 'Grok 4（最新）' },
      { id: 'grok-3', label: 'Grok 3' },
    ],
    needsKey: true,
  },
  {
    key: 'mistral', name: 'Mistral', emoji: '🌊', tag: '欧洲开源',
    desc: '开源旗舰，多语言',
    baseUrl: 'https://api.mistral.ai/v1',
    models: [
      { id: 'mistral-large-latest', label: 'Mistral Large（旗舰）' },
      { id: 'mistral-small-latest', label: 'Mistral Small（快速）' },
    ],
    needsKey: true,
  },
  {
    key: 'minimax', name: 'MiniMax 海螺', emoji: '🐚', tag: '长上下文',
    desc: '204K 上下文',
    baseUrl: 'https://api.minimaxi.com/v1',
    models: [
      { id: 'MiniMax-M2.7', label: 'MiniMax M2.7（最新）' },
      { id: 'MiniMax-M2.5', label: 'MiniMax M2.5' },
    ],
    needsKey: true,
  },
  {
    key: 'openrouter', name: 'OpenRouter', emoji: '🔀', tag: '聚合路由',
    desc: '聚合多模型，统一 API',
    baseUrl: 'https://openrouter.ai/api/v1',
    models: [
      { id: 'auto', label: 'Auto（智能路由）' },
    ],
    needsKey: true,
  },
  {
    key: 'groq', name: 'Groq', emoji: '⚡', tag: '🆓 免费极速',
    desc: '最快推理，免费无需信用卡',
    baseUrl: 'https://api.groq.com/openai/v1',
    models: [
      { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B' },
      { id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B（极速）' },
    ],
    needsKey: true,
  },
  {
    key: 'ollama', name: 'Ollama 本地', emoji: '🏠', tag: '完全离线免费',
    desc: '在你电脑上本地运行',
    baseUrl: 'http://localhost:11434/v1',
    models: [
      { id: 'qwen2.5:7b', label: 'Qwen 2.5 7B（推荐）' },
      { id: 'llama3.1:8b', label: 'Llama 3.1 8B' },
      { id: 'deepseek-r1:8b', label: 'DeepSeek R1 8B' },
    ],
    needsKey: false,
  },
];

/**
 * Hook to get merged providers: hardcoded MODEL_PROVIDERS + dynamic from openclaw.json.
 * Custom providers added via CLI appear under "Custom" section.
 * Models from openclaw.json override hardcoded model lists for known providers.
 */
export function useDynamicProviders(): { providers: ModelProviderDef[]; loading: boolean } {
  const [merged, setMerged] = useState<ModelProviderDef[]>(MODEL_PROVIDERS);
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const handler = () => setRefreshKey((value) => value + 1);
    window.addEventListener('awareness-config-changed', handler);
    const unsubscribe = window.electronAPI?.onLocalModelProviderReady?.(() => handler());
    return () => {
      window.removeEventListener('awareness-config-changed', handler);
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    const hydrate = async () => {
      const localConfig = loadConfig();
      const hardcodedKeys = new Set(MODEL_PROVIDERS.map((provider) => provider.key));
      const dynamicMap = new Map<string, any>();

      for (const [key, profile] of Object.entries(localConfig.providerProfiles || {})) {
        dynamicMap.set(key, {
          key,
          baseUrl: profile.baseUrl,
          apiType: profile.apiType,
          hasApiKey: !!profile.apiKey,
          name: profile.name,
          needsKey: profile.needsKey,
          models: (profile.models || []).map((model) => ({
            id: model.id,
            name: model.name || model.label || model.id,
            reasoning: model.reasoning,
            contextWindow: model.contextWindow,
            maxTokens: model.maxTokens,
          })),
        });
      }

      if (window.electronAPI?.modelsReadProviders) {
        try {
          const res = await (window.electronAPI as any).modelsReadProviders();
          if (res?.success && Array.isArray(res.providers)) {
            for (const provider of res.providers) {
              const existing = dynamicMap.get(provider.key) || {};
              dynamicMap.set(provider.key, {
                ...provider,
                ...existing,
                models: existing.models?.length ? existing.models : (provider.models || []),
                hasApiKey: existing.hasApiKey || provider.hasApiKey,
                baseUrl: existing.baseUrl || provider.baseUrl || '',
                apiType: existing.apiType || provider.apiType,
              });
            }
          }
        } catch {
          // ignore openclaw read errors and fall back to local profiles
        }
      }

      const result = MODEL_PROVIDERS.map((hardcodedProvider) => {
        const dynamicProvider = dynamicMap.get(hardcodedProvider.key);
        if (!dynamicProvider) return hardcodedProvider;

        const hardcodedModelMap = new Map(hardcodedProvider.models.map((model) => [model.id, model.label]));
        const mergedModels = (dynamicProvider.models || []).map((model: any) => ({
          id: model.id,
          label: hardcodedModelMap.get(model.id) || model.label || model.name || model.id,
          ...(typeof model.reasoning === 'boolean' ? { reasoning: model.reasoning } : {}),
          ...(typeof model.contextWindow === 'number' ? { contextWindow: model.contextWindow } : {}),
          ...(typeof model.maxTokens === 'number' ? { maxTokens: model.maxTokens } : {}),
          ...(Array.isArray(model.input) ? { input: model.input } : {}),
        }));

        for (const hardcodedModel of hardcodedProvider.models) {
          if (!mergedModels.some((model: any) => model.id === hardcodedModel.id)) {
            mergedModels.push(hardcodedModel);
          }
        }

        return {
          ...hardcodedProvider,
          name: dynamicProvider.name || hardcodedProvider.name,
          desc: hardcodedProvider.desc,
          baseUrl: dynamicProvider.baseUrl || hardcodedProvider.baseUrl,
          apiType: dynamicProvider.apiType || hardcodedProvider.apiType,
          models: mergedModels,
          needsKey: typeof dynamicProvider.needsKey === 'boolean' ? dynamicProvider.needsKey : hardcodedProvider.needsKey,
        };
      });

      for (const [key, dynamicProvider] of dynamicMap.entries()) {
        if (!hardcodedKeys.has(key)) {
          const isWorkflowLocal = key === 'workflow-local';
          result.push({
            key,
            name: dynamicProvider.name || (isWorkflowLocal ? '本地模型 · WorkFlow Local' : key),
            emoji: dynamicProvider.emoji || (isWorkflowLocal ? '🧠' : '🔌'),
            tag: dynamicProvider.tag || (isWorkflowLocal ? '本地' : 'Custom'),
            desc: dynamicProvider.desc || (isWorkflowLocal ? '本机 llama.cpp 运行，无需 API Key' : dynamicProvider.baseUrl || 'Custom provider'),
            baseUrl: dynamicProvider.baseUrl || '',
            apiType: dynamicProvider.apiType,
            models: (dynamicProvider.models || []).map((model: any) => ({
              id: model.id,
              label: model.label || model.name || model.id,
              ...(typeof model.reasoning === 'boolean' ? { reasoning: model.reasoning } : {}),
              ...(typeof model.contextWindow === 'number' ? { contextWindow: model.contextWindow } : {}),
              ...(typeof model.maxTokens === 'number' ? { maxTokens: model.maxTokens } : {}),
              ...(Array.isArray(model.input) ? { input: model.input } : {}),
            })),
            // The bundled llama-server uses a fixed local bearer token, so it is
            // always "configured" and selectable without visiting Models first.
            needsKey: isWorkflowLocal ? false : typeof dynamicProvider.needsKey === 'boolean' ? dynamicProvider.needsKey : true,
          });
        }
      }

      if (!cancelled) {
        setMerged(result);
        setLoading(false);
      }
    };

    setLoading(true);
    hydrate();

    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  return { providers: merged, loading };
}
