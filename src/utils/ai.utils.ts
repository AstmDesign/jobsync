import { AiProvider } from "@/models/ai.model";
import { APP_CONSTANTS } from "@/lib/constants";
import {
  PROVIDER_REGISTRY,
  isLocalProvider,
} from "@/lib/ai/provider-registry";

// Re-export for backwards compatibility
export { convertResumeToText } from "@/lib/ai/tools/preprocessing";
export { convertJobToText } from "@/lib/ai/tools/preprocessing-job";

export interface LocalProviderConnectionResult {
  isConnected: boolean;
  error?: string;
}

// "Is the model server actually up?" — a real question only for a provider
// running on the user's own machine, so a hosted provider short-circuits to
// connected and lets the request itself report any auth problem.
//
// Registry-driven rather than Ollama-specific: the endpoint and the name in the
// error text both come from the provider entry, so a third local runtime needs
// no change here.
export const checkLocalProviderConnection = async (
  provider: AiProvider | string | undefined,
): Promise<LocalProviderConnectionResult> => {
  if (!isLocalProvider(provider)) {
    return { isConnected: true };
  }

  const entry = PROVIDER_REGISTRY[provider as string];
  const name = entry.shortName ?? entry.displayName;

  if (!entry.modelsEndpoint) {
    return { isConnected: true };
  }

  try {
    const response = await fetch(`/api/ai/${entry.modelsEndpoint}`, {
      signal: AbortSignal.timeout(APP_CONSTANTS.AI_OLLAMA_LIST_TIMEOUT_MS),
    });

    if (!response.ok) {
      // The route knows which URL it tried and why it failed — an unconfigured
      // base URL and an unreachable one need different fixes, and "not
      // responding" tells the user neither. Prefer its message over the
      // generic one, which stays as the fallback for an empty body.
      let serverError = "";
      try {
        serverError = (await response.json())?.error ?? "";
      } catch {
        // Non-JSON error body — fall back to the generic message.
      }
      return {
        isConnected: false,
        error:
          serverError || `${name} is not responding. Make sure it is running.`,
      };
    }

    return { isConnected: true };
  } catch (error) {
    console.warn(`${name} connection check failed:`, error);
    const errorMessage =
      error instanceof Error ? error.message : "Unknown error";
    return {
      isConnected: false,
      error: `Cannot connect to ${name}. Please make sure it is running. Error: ${errorMessage}`,
    };
  }
};
