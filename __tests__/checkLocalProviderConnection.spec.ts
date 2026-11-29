// Unit tests for checkLocalProviderConnection: hosted-provider short-circuit,
// reachable, unreachable, and thrown-error branches — plus the registry-driven
// endpoint, which must differ per local provider.

import { checkLocalProviderConnection } from "@/utils/ai.utils";
import { AiProvider } from "@/models/ai.model";

describe("checkLocalProviderConnection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns connected without fetching for hosted providers", async () => {
    const fetchSpy = vi.fn();
    global.fetch = fetchSpy as any;

    const result = await checkLocalProviderConnection(AiProvider.OPENAI);

    expect(result).toEqual({ isConnected: true });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("returns connected without fetching when the provider is undefined", async () => {
    const fetchSpy = vi.fn();
    global.fetch = fetchSpy as any;

    const result = await checkLocalProviderConnection(undefined);

    expect(result).toEqual({ isConnected: true });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("hits Ollama's tags endpoint for the ollama provider", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true }) as any;

    const result = await checkLocalProviderConnection(AiProvider.OLLAMA);

    expect(result).toEqual({ isConnected: true });
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/ai/ollama/tags",
      expect.any(Object),
    );
  });

  // The endpoint comes from the registry entry, not a hardcoded path: a second
  // local runtime must not be probed at Ollama's URL.
  it("hits the OpenAI-compatible models endpoint for the llama provider", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true }) as any;

    const result = await checkLocalProviderConnection(AiProvider.LLAMA);

    expect(result).toEqual({ isConnected: true });
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/ai/llama/models",
      expect.any(Object),
    );
  });

  it("returns disconnected when the endpoint responds not-ok", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false }) as any;

    const result = await checkLocalProviderConnection(AiProvider.OLLAMA);

    expect(result.isConnected).toBe(false);
    expect(result.error).toContain("not responding");
  });

  it("names the provider in the error so two local runtimes are distinguishable", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false }) as any;

    const result = await checkLocalProviderConnection(AiProvider.LLAMA);

    expect(result.isConnected).toBe(false);
    expect(result.error).toContain("Llama server");
  });

  it("returns disconnected with the error message when fetch throws", async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error("ECONNREFUSED")) as any;

    const result = await checkLocalProviderConnection(AiProvider.OLLAMA);

    expect(result.isConnected).toBe(false);
    expect(result.error).toContain("ECONNREFUSED");
  });
});
