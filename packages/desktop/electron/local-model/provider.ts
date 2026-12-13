import type { LocalModelSpec } from './types';

/** Provider key used for the bundled local model inside openclaw.json. */
export const LOCAL_PROVIDER_KEY = 'workflow-local';
/** API key value for the local OpenAI-compatible server (no secret required). */
export const LOCAL_PROVIDER_API_KEY = 'local';

export interface LocalProviderModel {
  id: string;
  name: string;
  reasoning: boolean;
  contextWindow: number;
  input: Array<'text' | 'image'>;
}

export interface LocalProviderEntry {
  baseUrl: string;
  apiKey: string;
  api: 'openai-completions';
  models: LocalProviderModel[];
}

export function localBaseUrl(port: number): string {
  return `http://127.0.0.1:${port}/v1`;
}

export function buildLocalProviderModel(spec: LocalModelSpec, ctx: number): LocalProviderModel {
  return {
    id: spec.id,
    name: spec.label,
    reasoning: false,
    contextWindow: ctx,
    input: spec.multimodal ? ['text', 'image'] : ['text'],
  };
}

/**
 * openclaw.json `models.providers` entry for the local llama-server.
 * Shape mirrors the provider entries the desktop app already syncs.
 */
export function buildLocalProviderEntry(port: number, spec: LocalModelSpec, ctx: number): LocalProviderEntry {
  return {
    baseUrl: localBaseUrl(port),
    apiKey: LOCAL_PROVIDER_API_KEY,
    api: 'openai-completions',
    models: [buildLocalProviderModel(spec, ctx)],
  };
}

/** Patch object suitable for deep-merging into openclaw.json. */
export function buildOpenClawPatch(port: number, spec: LocalModelSpec, ctx: number) {
  return {
    models: {
      providers: {
        [LOCAL_PROVIDER_KEY]: buildLocalProviderEntry(port, spec, ctx),
      },
    },
  };
}
