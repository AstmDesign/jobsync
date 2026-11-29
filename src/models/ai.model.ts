// Re-export types from schemas
export type {
  JobMatchRecommendation,
  JobMatchScores,
  JobMatchResult,
  JobMatchData,
} from "./ai.schemas";

// AI MODEL

export interface AiModel {
  provider: AiProvider;
  model: string | undefined;
}

// Provider enum - extensible for future providers
export enum AiProvider {
  OLLAMA = "ollama",
  // Any local OpenAI-compatible server (llama.cpp, LM Studio, vLLM).
  LLAMA = "llama",
  OPENAI = "openai",
  DEEPSEEK = "deepseek",
  GEMINI = "gemini",
  OPENROUTER = "openrouter",
}

// Default models per provider
export enum OllamaModel {
  LLAMA3_1 = "llama3.1",
  LLAMA3_2 = "llama3.2",
}

// Local OpenAI-compatible servers don't agree on model ids: llama.cpp's
// llama-server ignores the field and serves whatever weights it was started
// with, while LM Studio echoes the loaded file name. "local-model" is LM
// Studio's documented stand-in and llama.cpp accepts any string, so it is the
// safest fallback when the user hasn't picked a model in Settings.
export const LLAMA_FALLBACK_MODEL = "local-model";

export enum OpenaiModel {
  GPT3_5 = "gpt-3.5-turbo",
  GPT4O = "gpt-4o",
  GPT4O_MINI = "gpt-4o-mini",
}

export enum DeepseekModel {
  DEEPSEEK_CHAT = "deepseek-chat",
  DEEPSEEK_REASONER = "deepseek-reasoner",
}

export enum GeminiModel {
  GEMINI_2_0_FLASH = "gemini-2.0-flash",
  GEMINI_2_0_FLASH_LITE = "gemini-2.0-flash-lite",
  GEMINI_1_5_PRO = "gemini-1.5-pro",
  GEMINI_1_5_FLASH = "gemini-1.5-flash",
}

export const defaultModel: AiModel = {
  provider: AiProvider.OLLAMA,
  model: OllamaModel.LLAMA3_1,
};
