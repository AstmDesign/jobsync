import "server-only";

import { createOpenAI } from "@ai-sdk/openai";
import { createOllama } from "ollama-ai-provider-v2";
import { createDeepSeek } from "@ai-sdk/deepseek";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { APP_CONSTANTS } from "@/lib/constants";
import { PROVIDER_REGISTRY, isLocalProvider } from "@/lib/ai/provider-registry";
import { resolveApiKey } from "@/lib/api-key-resolver";

// The OpenAI SDK appends /chat/completions to whatever it is given, so the
// base URL has to end at /v1. Accepts the bare origin people naturally type
// ("http://127.0.0.1:8888") as well as a trailing slash, and leaves an
// already-correct URL alone.
export function normalizeLlamaBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  return /\/v\d+$/.test(trimmed) ? trimmed : `${trimmed}/v1`;
}

export const PROVIDER_FACTORIES: Record<
  string,
  (credential: string, modelName: string) => any
> = {
  openai: (apiKey, model) => createOpenAI({ apiKey })(model),
  openrouter: (apiKey, model) =>
    createOpenAI({ apiKey, baseURL: "https://openrouter.ai/api/v1" })(model),
  deepseek: (apiKey, model) => createDeepSeek({ apiKey })(model),
  ollama: (baseURL, model) =>
    createOllama({ baseURL: baseURL + "/api" })(model),
  // .chat() on purpose: calling the provider directly targets OpenAI's
  // /responses endpoint, which no local runtime implements. .chat() pins it to
  // /chat/completions, which all of them do — including tool calls.
  //
  // The stored credential is the base URL, so the key comes from the
  // environment: local servers ignore Authorization entirely, but the SDK
  // refuses to build a client without a key, and a server started with
  // --api-key needs the real one.
  llama: (baseURL, model) =>
    createOpenAI({
      baseURL: normalizeLlamaBaseUrl(baseURL),
      apiKey: process.env.LLAMA_API_KEY || "local",
      name: "llama",
    }).chat(model),
  gemini: (apiKey, model) => createGoogleGenerativeAI({ apiKey })(model),
};

export const PROVIDER_VERIFIERS: Record<
  string,
  (key: string) => Promise<{ success: boolean; error?: string }>
> = {
  openai: async (key) => {
    const res = await fetch("https://api.openai.com/v1/models", {
      headers: { Authorization: `Bearer ${key}` },
    });
    if (!res.ok)
      return {
        success: false,
        error:
          res.status === 401
            ? "Invalid API key"
            : `OpenAI returned ${res.status}`,
      };
    return { success: true };
  },

  openrouter: async (key) => {
    const res = await fetch("https://openrouter.ai/api/v1/models", {
      headers: { Authorization: `Bearer ${key}` },
    });
    if (!res.ok)
      return {
        success: false,
        error:
          res.status === 401
            ? "Invalid API key"
            : `OpenRouter returned ${res.status}`,
      };
    return { success: true };
  },

  deepseek: async (key) => {
    const res = await fetch("https://api.deepseek.com/models", {
      headers: { Authorization: `Bearer ${key}` },
    });
    if (!res.ok)
      return {
        success: false,
        error:
          res.status === 401
            ? "Invalid API key"
            : `DeepSeek returned ${res.status}`,
      };
    return { success: true };
  },

  ollama: async (key) => {
    const baseUrl = key.replace(/\/+$/, "");
    try {
      const res = await fetch(`${baseUrl}/api/tags`, {
        signal: AbortSignal.timeout(APP_CONSTANTS.AI_OLLAMA_LIST_TIMEOUT_MS),
      });
      if (!res.ok)
        return {
          success: false,
          error: `Cannot connect to Ollama at ${baseUrl}`,
        };
      return { success: true };
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") {
        return {
          success: false,
          error: `Ollama at ${baseUrl} did not respond in time. Please make sure Ollama is running.`,
        };
      }
      if (
        error instanceof TypeError &&
        /failed to parse url/i.test(error.message)
      ) {
        return {
          success: false,
          error: `Invalid Ollama URL: ${baseUrl}`,
        };
      }
      return {
        success: false,
        error: `Cannot connect to Ollama at ${baseUrl}. Please make sure Ollama is running.`,
      };
    }
  },

  // Reachability, not authentication. A 404 counts as success: llama.cpp and
  // some vLLM builds answer /v1/models with 404 while serving
  // /v1/chat/completions perfectly well, and refusing to save a URL that
  // works would be wrong. Only "nothing answered" is a failure.
  llama: async (key) => {
    const baseUrl = normalizeLlamaBaseUrl(key);
    try {
      const res = await fetch(`${baseUrl}/models`, {
        signal: AbortSignal.timeout(APP_CONSTANTS.AI_OLLAMA_LIST_TIMEOUT_MS),
      });
      if (!res.ok && res.status !== 404 && res.status !== 401) {
        return {
          success: false,
          error: `Server at ${baseUrl} answered ${res.status}. Check that it is an OpenAI-compatible endpoint.`,
        };
      }
      return { success: true };
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") {
        return {
          success: false,
          error: `No response from ${baseUrl} in time. Check that the server is running.`,
        };
      }
      if (
        error instanceof TypeError &&
        /failed to parse url/i.test(error.message)
      ) {
        return { success: false, error: `Invalid base URL: ${key}` };
      }
      return {
        success: false,
        error: `Cannot connect to ${baseUrl}. Check that the server is running and the port is right.`,
      };
    }
  },

  gemini: async (key) => {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${key}`,
    );
    if (!res.ok)
      return {
        success: false,
        error:
          res.status === 400 || res.status === 403
            ? "Invalid API key"
            : `Gemini returned ${res.status}`,
      };
    return { success: true };
  },
};

// Run pre-flight. For a provider on the user's own machine "is it up?" is a
// question worth answering before a run starts, so a stopped server fails fast
// with a message the user can act on instead of completing with zero matches.
// Hosted providers skip it: the request itself is the only real check, and
// burning a /models call on every run would be waste.
//
// Registry-driven so a third local runtime needs no new call site.
export async function checkLocalProviderReachable(
  provider: string,
  userId: string,
): Promise<{ success: boolean; error?: string }> {
  if (!isLocalProvider(provider)) return { success: true };

  const verifier = PROVIDER_VERIFIERS[provider];
  if (!verifier) return { success: true };

  const entry = PROVIDER_REGISTRY[provider];
  const name = entry.shortName ?? entry.displayName;

  // resolveApiKey falls back to the env var and then the registry default, so
  // an empty result means the provider is genuinely unconfigured.
  const credential = await resolveApiKey(userId, provider);
  if (!credential) {
    return {
      success: false,
      error: `No base URL configured for ${name}. Add it in API Keys settings.`,
    };
  }

  const result = await verifier(credential);
  if (result.success) return result;
  return {
    success: false,
    error:
      result.error || `${name} is not available. Make sure it is running.`,
  };
}
