"use client";
import { useCallback, useEffect, useState } from "react";
import {
  AiModel,
  AiProvider,
  defaultModel,
  OpenaiModel,
  DeepseekModel,
  GeminiModel,
} from "@/models/ai.model";
import {
  PROVIDER_REGISTRY,
  AI_PROVIDERS,
} from "@/lib/ai/provider-registry";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import { Label } from "../ui/label";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { toastSuccess, toastError } from "@/lib/toast";
import { XCircle, Loader2, RefreshCw } from "lucide-react";
import { checkLocalProviderConnection } from "@/utils/ai.utils";
import { getUserSettings, updateAiSettings } from "@/actions/userSettings.actions";
import { useAgentChat } from "@/components/agent/AgentChatProvider";

function AiSettings() {
  const { isOpen: isAgentChatOpen, refreshPreflight } = useAgentChat();
  const [selectedModel, setSelectedModel] = useState<AiModel>(defaultModel);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [isLoadingModels, setIsLoadingModels] = useState(false);
  const [isLoadingSettings, setIsLoadingSettings] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isInitialized, setIsInitialized] = useState(false);
  const [fetchError, setFetchError] = useState<string>("");
  const [connectionError, setConnectionError] = useState<string>("");
  // Typed-in model name instead of the dropdown. Only offered for providers
  // whose registry entry sets allowManualModel — a local OpenAI-compatible
  // server may not implement GET /v1/models at all, or may expose an id that
  // differs from the one the loaded weights answer to.
  const [manualModel, setManualModel] = useState(false);

  const providerEntry = PROVIDER_REGISTRY[selectedModel.provider];
  const allowManualModel = providerEntry?.allowManualModel ?? false;

  const setSelectedProvider = (provider: AiProvider) => {
    setSelectedModel({ provider, model: undefined });
    setFetchError("");
    setConnectionError("");
    setManualModel(false);
  };

  const setSelectedProviderModel = (model: string) => {
    setSelectedModel({ ...selectedModel, model });
  };

  useEffect(() => {
    const fetchSettings = async () => {
      setIsLoadingSettings(true);
      try {
        const settingsResult = await getUserSettings();

        if (settingsResult.success && settingsResult.data?.settings?.ai) {
          const aiSettings = settingsResult.data.settings.ai;
          setSelectedModel({
            provider: aiSettings.provider || defaultModel.provider,
            model: aiSettings.model,
          });
        }
      } catch (error) {
        console.error("Error fetching user settings:", error);
      } finally {
        setIsLoadingSettings(false);
        setIsInitialized(true);
      }
    };
    fetchSettings();
  }, []);

  const getFallbackModels = (provider: AiProvider): string[] => {
    switch (provider) {
      case AiProvider.OPENAI:
        return Object.values(OpenaiModel);
      case AiProvider.DEEPSEEK:
        return Object.values(DeepseekModel);
      case AiProvider.GEMINI:
        return Object.values(GeminiModel);
      default:
        return [];
    }
  };

  const fetchModelsForProvider = useCallback(
    (provider: AiProvider) => {
      const entry = PROVIDER_REGISTRY[provider];
      if (!entry) return () => {};
      const name = entry.shortName ?? entry.displayName;

      if (!entry.modelsEndpoint) {
        const fallbackModels = getFallbackModels(provider);
        setFetchedModels(fallbackModels);
        setSelectedModel((prev) =>
          prev.model && !fallbackModels.includes(prev.model)
            ? { ...prev, model: undefined }
            : prev,
        );
        return () => {};
      }

      const fallback = getFallbackModels(provider);
      let cancelled = false;
      setIsLoadingModels(true);
      setFetchError("");
      setConnectionError("");

      (async () => {
        try {
          if (entry.category === "local") {
            const connResult = await checkLocalProviderConnection(provider);
            if (!connResult.isConnected) {
              if (!cancelled) {
                setFetchedModels(fallback);
                setConnectionError(
                  connResult.error || `${name} is not reachable.`,
                );
                // Nothing to pick from, so let the user name the model that
                // the server will be serving once it is back up.
                if (entry.allowManualModel) setManualModel(true);
              }
              return;
            }
          }
          const response = await fetch(`/api/ai/${entry.modelsEndpoint}`);
          if (!response.ok) {
            const errorData = await response.json().catch(() => null);
            const errorMsg = errorData?.error
              || (entry.category === "local"
                ? `Failed to fetch ${name} models. Make sure it is running.`
                : `Failed to fetch ${name} models. Please check your API key in API Keys settings.`);
            if (!cancelled) {
              setFetchError(errorMsg);
              setFetchedModels(fallback);
              if (entry.allowManualModel) setManualModel(true);
            }
            return;
          }
          const data = await response.json();
          const models = entry.parseModelsResponse?.(data) ?? [];
          const finalModels = models.length > 0 ? models : fallback;
          if (!cancelled) {
            setFetchedModels(finalModels);
            // A manual-model provider's saved value can legitimately be absent
            // from the list (or there may be no list at all), so it is never
            // cleared here — only providers with an authoritative catalogue
            // get their stale selection dropped.
            if (!entry.allowManualModel) {
              setSelectedModel((prev) =>
                prev.model && !finalModels.includes(prev.model)
                  ? { ...prev, model: undefined }
                  : prev,
              );
            } else if (finalModels.length === 0) {
              setManualModel(true);
            } else if (finalModels.length === 1) {
              // A single-model server — llama-server serves exactly the
              // weights it was started with — has nothing to choose between,
              // so leaving the field blank would be a pointless extra step.
              // Only fills an empty selection; a saved choice is never
              // overwritten.
              setManualModel(false);
              setSelectedModel((prev) =>
                prev.model ? prev : { ...prev, model: finalModels[0] },
              );
            }
          }
        } catch (error) {
          console.error(`Error fetching ${entry.displayName} models:`, error);
          if (!cancelled) {
            setFetchedModels(fallback);
            setFetchError(
              entry.category === "local"
                ? `Failed to fetch ${name} models. Make sure it is running.`
                : `Failed to fetch ${name} models. Please check your API key in API Keys settings.`,
            );
            if (entry.allowManualModel) setManualModel(true);
          }
        } finally {
          if (!cancelled) setIsLoadingModels(false);
        }
      })();

      return () => { cancelled = true; };
    },
    [],
  );

  useEffect(() => {
    if (!isInitialized) return;
    return fetchModelsForProvider(selectedModel.provider);
  }, [selectedModel.provider, isInitialized, fetchModelsForProvider]);

  const retryConnection = () => {
    fetchModelsForProvider(selectedModel.provider);
  };

  const saveModelSettings = async () => {
    if (!selectedModel.model) {
      toastError("Please select a model to save.");
      return;
    }
    setIsSaving(true);
    try {
      const result = await updateAiSettings({
        provider: selectedModel.provider,
        model: selectedModel.model,
      });
      if (result.success) {
        toastSuccess("AI Settings saved successfully.", "Saved!");
        if (isAgentChatOpen) void refreshPreflight();
      } else {
        toastError(result.message || "Failed to save AI settings.");
      }
    } catch (error) {
      console.error("Error saving AI settings:", error);
      toastError("Failed to save AI settings.");
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoadingSettings) {
    return (
      <div className="space-y-4">
        <div>
          <h3 className="text-lg font-medium">AI Provider</h3>
          <p className="text-sm text-muted-foreground">
            Configure your AI service provider and model.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Loading settings...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-lg font-medium">AI Provider</h3>
        <p className="text-sm text-muted-foreground">
          Configure your AI service provider and model.
        </p>
      </div>
      <div>
        <Label className="my-4" htmlFor="ai-provider">
          AI Service Provider
        </Label>
        <Select
          value={selectedModel.provider}
          onValueChange={setSelectedProvider}
        >
          <SelectTrigger
            id="ai-provider"
            aria-label="Select AI provider"
            className="w-[180px]"
          >
            <SelectValue placeholder="Select AI Service Provider" />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {AI_PROVIDERS.map((id) => {
                const entry = PROVIDER_REGISTRY[id];
                return (
                  <SelectItem key={id} value={id}>
                    {entry.displayName}
                  </SelectItem>
                );
              })}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
      <div>
        <Label className="my-4" htmlFor="ai-model">
          Model
        </Label>
        <div className="flex flex-wrap items-start gap-2">
          {allowManualModel && manualModel ? (
            <Input
              id="ai-model"
              aria-label="Model name"
              className="w-[220px]"
              placeholder="e.g. qwen2.5-coder or local-model"
              value={selectedModel.model ?? ""}
              onChange={(e) => setSelectedProviderModel(e.target.value)}
            />
          ) : (
            <Select
              value={isLoadingModels ? undefined : selectedModel.model}
              onValueChange={setSelectedProviderModel}
              disabled={isLoadingModels}
            >
              <SelectTrigger
                id="ai-model"
                aria-label="Select Model"
                className="w-[180px]"
              >
                <SelectValue
                  placeholder={
                    isLoadingModels ? "Loading models..." : "Select AI Model"
                  }
                />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {fetchedModels.map((model) => (
                    <SelectItem key={model} value={model}>
                      {model}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          )}
          {allowManualModel && (
            <Button
              variant="link"
              size="sm"
              className="h-9 px-1 text-muted-foreground"
              onClick={() => setManualModel((prev) => !prev)}
              // Switching back to the list makes no sense when there isn't one.
              disabled={!manualModel ? false : fetchedModels.length === 0}
            >
              {manualModel ? "Choose from list" : "Type a model name"}
            </Button>
          )}
          {fetchError && (
            <div className="flex items-start gap-1 text-red-600 text-sm mt-2">
              <XCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{fetchError}</span>
            </div>
          )}
          {connectionError && (
            <div className="flex items-start gap-2 mt-2">
              <Button
                variant="outline"
                size="sm"
                className="h-6 shrink-0 text-muted-foreground"
                onClick={retryConnection}
                disabled={isLoadingModels}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isLoadingModels ? "animate-spin" : ""}`} />
                Retry
              </Button>
              <div className="flex items-start gap-1 text-red-600 text-sm">
                <XCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{connectionError}</span>
              </div>
            </div>
          )}
        </div>
      </div>
      <Button
        className="mt-4"
        onClick={saveModelSettings}
        disabled={!selectedModel.model || isLoadingModels || isSaving}
      >
        {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        Save
      </Button>
    </div>
  );
}

export default AiSettings;
