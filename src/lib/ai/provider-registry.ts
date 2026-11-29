export type CredentialType = "api-key" | "base-url";
export type ProviderCategory = "cloud" | "local";

export interface ProviderRegistryEntry {
  id: string;
  displayName: string;
  // Used in status text and error messages, where the full displayName would
  // read badly ("Llama (local, OpenAI-compatible) is not responding").
  shortName?: string;
  credentialType: CredentialType;
  category: ProviderCategory;
  envVar?: string;
  defaultCredential?: string;
  modelsEndpoint?: string;
  parseModelsResponse?: (data: any) => string[];
  requiresRunningCheck: boolean;
  supportsKeepAlive: boolean;
  // For OpenAI-compatible servers that don't implement GET /v1/models (or
  // expose a different id than the one the loaded weights answer to), the
  // model picker also accepts a typed-in name.
  allowManualModel?: boolean;
  keyConfig: {
    placeholder: string;
    inputType: "password" | "text";
    description: string;
    sensitive: boolean;
  };
}

export const PROVIDER_REGISTRY: Record<string, ProviderRegistryEntry> = {
  ollama: {
    id: "ollama",
    displayName: "Ollama",
    credentialType: "base-url",
    category: "local",
    envVar: "OLLAMA_BASE_URL",
    defaultCredential: "http://127.0.0.1:11434",
    modelsEndpoint: "ollama/tags",
    parseModelsResponse: (data) => data.models?.map((m: any) => m.name) ?? [],
    requiresRunningCheck: false,
    supportsKeepAlive: true,
    keyConfig: {
      placeholder: "http://127.0.0.1:11434",
      inputType: "text",
      description: "Base URL for your Ollama instance",
      sensitive: false,
    },
  },

  // Any local server that speaks the OpenAI HTTP API: llama.cpp's
  // llama-server, LM Studio, vLLM, text-generation-webui. One entry rather
  // than one per runtime, because the only thing that differs between them is
  // the base URL, which is user-editable anyway.
  llama: {
    id: "llama",
    displayName: "Llama (local, OpenAI-compatible)",
    shortName: "Llama server",
    credentialType: "base-url",
    category: "local",
    envVar: "LLAMA_BASE_URL",
    defaultCredential: "http://127.0.0.1:8888/v1",
    modelsEndpoint: "llama/models",
    // OpenAI's /models shape. Some servers answer with Ollama's {models:[{name}]}
    // instead, so both are accepted rather than showing an empty picker.
    parseModelsResponse: (data) =>
      (data.data?.map((m: any) => m.id) ??
        data.models?.map((m: any) => m.id ?? m.name) ??
        []).filter(Boolean),
    requiresRunningCheck: true,
    // No keep-alive: that is an Ollama-specific API, not part of the
    // OpenAI-compatible surface.
    supportsKeepAlive: false,
    allowManualModel: true,
    keyConfig: {
      placeholder: "http://127.0.0.1:8888/v1",
      inputType: "text",
      description:
        "Base URL of a local OpenAI-compatible server (llama.cpp, LM Studio, vLLM). Include the /v1 suffix.",
      sensitive: false,
    },
  },

  openai: {
    id: "openai",
    displayName: "OpenAI",
    credentialType: "api-key",
    category: "cloud",
    envVar: "OPENAI_API_KEY",
    modelsEndpoint: "openai/models",
    parseModelsResponse: (data) =>
      (data.data?.map((m: any) => m.id) ?? [])
        .filter((id: string) => id.startsWith("gpt-") || id.startsWith("o"))
        .sort(),
    requiresRunningCheck: false,
    supportsKeepAlive: false,
    keyConfig: {
      placeholder: "sk-...",
      inputType: "password",
      description: "Used for GPT models in resume review and job matching",
      sensitive: true,
    },
  },

  deepseek: {
    id: "deepseek",
    displayName: "DeepSeek",
    credentialType: "api-key",
    category: "cloud",
    envVar: "DEEPSEEK_API_KEY",
    modelsEndpoint: "deepseek/models",
    parseModelsResponse: (data) => data.data?.map((m: any) => m.id) ?? [],
    requiresRunningCheck: false,
    supportsKeepAlive: false,
    keyConfig: {
      placeholder: "sk-...",
      inputType: "password",
      description: "Used for DeepSeek models in resume review and job matching",
      sensitive: true,
    },
  },
  openrouter: {
    id: "openrouter",
    displayName: "OpenRouter",
    credentialType: "api-key",
    category: "cloud",
    envVar: "OPENROUTER_API_KEY",
    modelsEndpoint: "openrouter/models",
    parseModelsResponse: (data) =>
      (data.data?.map((m: any) => m.id) ?? []).sort(),
    requiresRunningCheck: false,
    supportsKeepAlive: false,
    keyConfig: {
      placeholder: "sk-or-...",
      inputType: "password",
      description: "Access 200+ models from multiple providers via OpenRouter",
      sensitive: true,
    },
  },

  gemini: {
    id: "gemini",
    displayName: "Google Gemini",
    credentialType: "api-key",
    category: "cloud",
    envVar: "GEMINI_API_KEY",
    modelsEndpoint: "gemini/models",
    parseModelsResponse: (data) =>
      data.models?.map((m: any) => m.name?.replace("models/", "")) ?? [],
    requiresRunningCheck: false,
    supportsKeepAlive: false,
    keyConfig: {
      placeholder: "AIza...",
      inputType: "password",
      description: "Used for Gemini models in resume review and job matching",
      sensitive: true,
    },
  },
};

export const AI_PROVIDERS = [
  "ollama",
  "llama",
  "openai",
  "deepseek",
  "openrouter",
  "gemini",
] as const;
export type AiProviderId = (typeof AI_PROVIDERS)[number];

export function getAiProviders(): ProviderRegistryEntry[] {
  return AI_PROVIDERS.map((id) => PROVIDER_REGISTRY[id]);
}

// A provider that runs on the user's own machine, so "is it up?" is a real
// question with a useful answer. Everything that used to special-case Ollama
// asks this instead, so a second local runtime needs no new branches.
export function isLocalProvider(providerId: string | undefined): boolean {
  if (!providerId) return false;
  return PROVIDER_REGISTRY[providerId]?.category === "local";
}
