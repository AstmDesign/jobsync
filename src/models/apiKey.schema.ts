import { z } from "zod";

export const apiKeySaveSchema = z.object({
  provider: z.enum([
    "openai",
    "deepseek",
    "openrouter",
    "ollama",
    "llama",
    "gemini",
  ]),
  // Also carries a base URL for the local providers, hence the generic message.
  key: z.string().min(1, "A value is required"),
  label: z.string().optional(),
  sensitive: z.boolean().default(true),
});

export type ApiKeySaveInput = z.infer<typeof apiKeySaveSchema>;
