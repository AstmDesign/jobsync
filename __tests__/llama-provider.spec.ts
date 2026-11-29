// The local OpenAI-compatible ("llama") provider: base-URL normalization, the
// deliberately forgiving reachability verifier, the shared server-side
// pre-flight, and the registry entry the whole feature is driven from.

vi.mock("server-only", () => ({}));

vi.mock("@ai-sdk/openai", () => ({ createOpenAI: vi.fn() }));
vi.mock("@ai-sdk/deepseek", () => ({ createDeepSeek: vi.fn() }));
vi.mock("@ai-sdk/google", () => ({ createGoogleGenerativeAI: vi.fn() }));
vi.mock("ollama-ai-provider-v2", () => ({ createOllama: vi.fn() }));

vi.mock("@/lib/api-key-resolver", () => ({
  resolveApiKey: vi.fn(async () => "http://127.0.0.1:8888/v1"),
}));

import { createOpenAI } from "@ai-sdk/openai";
import { resolveApiKey } from "@/lib/api-key-resolver";
import {
  PROVIDER_FACTORIES,
  PROVIDER_VERIFIERS,
  checkLocalProviderReachable,
  normalizeLlamaBaseUrl,
} from "@/lib/ai/provider-registry.server";
import {
  PROVIDER_REGISTRY,
  getAiProviders,
  isLocalProvider,
} from "@/lib/ai/provider-registry";
import { AiProvider } from "@/models/ai.model";

describe("normalizeLlamaBaseUrl", () => {
  // The OpenAI SDK appends /chat/completions, so the URL must end at /v1 —
  // but "http://127.0.0.1:8888" is what people actually type.
  it("appends /v1 to a bare origin", () => {
    expect(normalizeLlamaBaseUrl("http://127.0.0.1:8888")).toBe(
      "http://127.0.0.1:8888/v1",
    );
  });

  it("strips trailing slashes before appending", () => {
    expect(normalizeLlamaBaseUrl("http://127.0.0.1:8888//")).toBe(
      "http://127.0.0.1:8888/v1",
    );
  });

  it("leaves an already-versioned URL alone", () => {
    expect(normalizeLlamaBaseUrl("http://127.0.0.1:8888/v1")).toBe(
      "http://127.0.0.1:8888/v1",
    );
  });

  it("does not double up when a trailing slash follows /v1", () => {
    expect(normalizeLlamaBaseUrl("http://127.0.0.1:8888/v1/")).toBe(
      "http://127.0.0.1:8888/v1",
    );
  });

  it("tolerates surrounding whitespace from a pasted URL", () => {
    expect(normalizeLlamaBaseUrl("  http://127.0.0.1:8888  ")).toBe(
      "http://127.0.0.1:8888/v1",
    );
  });
});

describe("PROVIDER_VERIFIERS.llama", () => {
  beforeEach(() => vi.clearAllMocks());

  it("succeeds when the models endpoint answers", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200 }) as any;

    const result = await PROVIDER_VERIFIERS.llama("http://127.0.0.1:8888");

    expect(result).toEqual({ success: true });
    expect(global.fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:8888/v1/models",
      expect.any(Object),
    );
  });

  // llama.cpp's llama-server and some vLLM builds answer /v1/models with 404
  // while serving /v1/chat/completions fine. Refusing the URL would be wrong.
  it("treats 404 as reachable", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 404 }) as any;

    expect(await PROVIDER_VERIFIERS.llama("http://127.0.0.1:8888")).toEqual({
      success: true,
    });
  });

  // A server started with --api-key rejects the listing but still serves chat.
  it("treats 401 as reachable", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 401 }) as any;

    expect(await PROVIDER_VERIFIERS.llama("http://127.0.0.1:8888")).toEqual({
      success: true,
    });
  });

  it("fails on a status that means the endpoint is not OpenAI-compatible", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500 }) as any;

    const result = await PROVIDER_VERIFIERS.llama("http://127.0.0.1:8888");

    expect(result.success).toBe(false);
    expect(result.error).toContain("500");
  });

  it("reports a timeout distinctly from a refused connection", async () => {
    const timeout = Object.assign(new Error("timed out"), {
      name: "TimeoutError",
    });
    global.fetch = vi.fn().mockRejectedValue(timeout) as any;

    const result = await PROVIDER_VERIFIERS.llama("http://127.0.0.1:8888");

    expect(result.success).toBe(false);
    expect(result.error).toContain("No response");
  });

  it("reports a malformed URL as such", async () => {
    global.fetch = vi
      .fn()
      .mockRejectedValue(new TypeError("Failed to parse URL from nonsense")) as any;

    const result = await PROVIDER_VERIFIERS.llama("nonsense");

    expect(result.success).toBe(false);
    expect(result.error).toContain("Invalid base URL");
  });

  it("reports a refused connection", async () => {
    global.fetch = vi
      .fn()
      .mockRejectedValue(new Error("ECONNREFUSED")) as any;

    const result = await PROVIDER_VERIFIERS.llama("http://127.0.0.1:8888");

    expect(result.success).toBe(false);
    expect(result.error).toContain("Cannot connect");
  });
});

describe("PROVIDER_FACTORIES.llama", () => {
  beforeEach(() => vi.clearAllMocks());

  // Calling the provider as a function would target OpenAI's /responses
  // endpoint, which no local runtime implements — .chat() pins it to
  // /chat/completions. Regressing this breaks every local run, so it is pinned.
  it("builds the model through .chat() with the normalized base URL", () => {
    const model = { modelId: "local-model" };
    const chat = vi.fn().mockReturnValue(model);
    (createOpenAI as any).mockReturnValue({ chat });

    const result = PROVIDER_FACTORIES.llama(
      "http://127.0.0.1:8888",
      "local-model",
    );

    expect(createOpenAI).toHaveBeenCalledWith(
      expect.objectContaining({
        baseURL: "http://127.0.0.1:8888/v1",
        // Keyed as "llama", which is why the Ollama-specific providerOptions
        // scattered through the call sites are inert for this provider.
        name: "llama",
      }),
    );
    expect(chat).toHaveBeenCalledWith("local-model");
    expect(result).toBe(model);
  });
});

describe("checkLocalProviderReachable", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (resolveApiKey as any).mockResolvedValue("http://127.0.0.1:8888/v1");
  });

  it("skips the probe for a hosted provider", async () => {
    const fetchSpy = vi.fn();
    global.fetch = fetchSpy as any;

    expect(await checkLocalProviderReachable("openai", "u1")).toEqual({
      success: true,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(resolveApiKey).not.toHaveBeenCalled();
  });

  it("passes when the local server answers", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200 }) as any;

    expect(await checkLocalProviderReachable("llama", "u1")).toEqual({
      success: true,
    });
  });

  it("fails with the verifier's message when the server is down", async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error("ECONNREFUSED")) as any;

    const result = await checkLocalProviderReachable("llama", "u1");

    expect(result.success).toBe(false);
    expect(result.error).toContain("Cannot connect");
  });

  // resolveApiKey already falls back to the env var and the registry default,
  // so nothing coming back means genuinely unconfigured — worth saying plainly
  // instead of letting the run finish with zero matches.
  it("fails with an actionable message when no base URL is configured", async () => {
    (resolveApiKey as any).mockResolvedValue(undefined);

    const result = await checkLocalProviderReachable("llama", "u1");

    expect(result.success).toBe(false);
    expect(result.error).toContain("No base URL configured");
    expect(result.error).toContain("Llama server");
  });

  it("probes Ollama through the same entry point", async () => {
    (resolveApiKey as any).mockResolvedValue("http://127.0.0.1:11434");
    global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200 }) as any;

    expect(await checkLocalProviderReachable("ollama", "u1")).toEqual({
      success: true,
    });
    expect(global.fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:11434/api/tags",
      expect.any(Object),
    );
  });
});

describe("llama registry entry", () => {
  const entry = PROVIDER_REGISTRY[AiProvider.LLAMA];

  it("is registered as a local provider", () => {
    expect(entry).toBeDefined();
    expect(entry.category).toBe("local");
    expect(isLocalProvider(AiProvider.LLAMA)).toBe(true);
  });

  it("stores a base URL rather than an API key", () => {
    expect(entry.credentialType).toBe("base-url");
    expect(entry.defaultCredential).toBe("http://127.0.0.1:8888/v1");
    expect(entry.envVar).toBe("LLAMA_BASE_URL");
  });

  // The server may not implement GET /v1/models at all, so the picker has to
  // let the user type a model name.
  it("allows manual model entry", () => {
    expect(entry.allowManualModel).toBe(true);
  });

  it("has a short name fit for status text and errors", () => {
    expect(entry.shortName).toBe("Llama server");
  });

  it("probes its own endpoint, not Ollama's", () => {
    expect(entry.modelsEndpoint).toBe("llama/models");
    expect(entry.modelsEndpoint).not.toBe(
      PROVIDER_REGISTRY[AiProvider.OLLAMA].modelsEndpoint,
    );
  });

  it("appears in the provider list the settings UIs render from", () => {
    expect(getAiProviders().map((p) => p.id)).toContain(AiProvider.LLAMA);
  });
});
