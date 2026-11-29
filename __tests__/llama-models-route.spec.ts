// Tests for GET /api/ai/llama/models. The contract that matters: a local
// OpenAI-compatible server that does not implement /v1/models is NOT an error
// — the picker falls back to manual entry — so only "nothing answered at all"
// is reported as a failure.

vi.mock("@/auth", () => ({ auth: vi.fn() }));

vi.mock("next/server", () => ({
  NextResponse: {
    json: (data: unknown, init?: { status?: number }) => ({
      status: init?.status ?? 200,
      json: async () => data,
    }),
  },
}));

vi.mock("@/lib/api-key-resolver", () => ({ resolveApiKey: vi.fn() }));

vi.mock("@/lib/ai/provider-registry.server", () => ({
  normalizeLlamaBaseUrl: (url: string) => {
    const trimmed = url.trim().replace(/\/+$/, "");
    return /\/v\d+$/.test(trimmed) ? trimmed : `${trimmed}/v1`;
  },
}));

vi.mock("@/lib/telemetry", () => ({
  log: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

import { GET } from "@/app/api/ai/llama/models/route";
import { auth } from "@/auth";
import { resolveApiKey } from "@/lib/api-key-resolver";

describe("GET /api/ai/llama/models", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (auth as any).mockResolvedValue({ user: { id: "user-1" } });
    (resolveApiKey as any).mockResolvedValue("http://127.0.0.1:8888");
  });

  it("returns 401 when unauthenticated", async () => {
    (auth as any).mockResolvedValue(null);

    const res = await GET();

    expect(res.status).toBe(401);
  });

  it("returns 401 when no base URL is configured", async () => {
    (resolveApiKey as any).mockResolvedValue(undefined);

    const res = await GET();

    expect(res.status).toBe(401);
    expect((await res.json()).error).toContain("No base URL");
  });

  it("proxies the model list from the normalized /v1/models URL", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ id: "qwen2.5-coder" }] }),
    }) as any;

    const res = await GET();

    expect(global.fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:8888/v1/models",
      expect.any(Object),
    );
    expect(await res.json()).toEqual({ data: [{ id: "qwen2.5-coder" }] });
  });

  // llama.cpp answers 404 here while serving chat fine. Surfacing that as an
  // error would block a working setup.
  it("returns an empty list with 200 when neither endpoint answers", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 404 }) as any;

    const res = await GET();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: [] });
  });

  // The point of the /props fallback: the user should not have to type a
  // model name that the server already knows.
  it("detects the loaded model from /props when /v1/models 404s", async () => {
    global.fetch = vi.fn(async (url: string) => {
      if (url.endsWith("/props")) {
        return {
          ok: true,
          json: async () => ({ model_path: "/models/qwen2.5-coder-7b.gguf" }),
        };
      }
      return { ok: false, status: 404 };
    }) as any;

    const res = await GET();

    // /props sits at the server root, above the /v1 the chat API needs.
    expect(global.fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:8888/props",
      expect.any(Object),
    );
    // The basename, not the full path — llama-server ignores the field and
    // a path reads badly in a dropdown.
    expect(await res.json()).toEqual({
      data: [{ id: "qwen2.5-coder-7b.gguf" }],
    });
  });

  // Some builds answer 200 with an empty list, which is no more useful to the
  // picker than a 404.
  it("falls back to /props when the list is present but empty", async () => {
    global.fetch = vi.fn(async (url: string) => {
      if (url.endsWith("/props")) {
        return {
          ok: true,
          json: async () => ({
            default_generation_settings: { model: "/srv/llama-3.1-8b.gguf" },
          }),
        };
      }
      return { ok: true, json: async () => ({ data: [] }) };
    }) as any;

    const res = await GET();

    expect(await res.json()).toEqual({ data: [{ id: "llama-3.1-8b.gguf" }] });
  });

  // llama.cpp's router lists its whole models_dir; picking an unloaded model
  // makes the first request stall while the router swaps it in.
  it("puts the currently loaded model first", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        object: "list",
        data: [
          { id: "DeepSeek-R1-70B", status: { value: "unloaded" } },
          { id: "Qwen3.5-9B-Q4_K_M", status: { value: "loaded" } },
          { id: "Qwen3-Coder-30B", status: { value: "unloaded" } },
        ],
      }),
    }) as any;

    const data = (await (await GET()).json()) as any;

    expect(data.data[0].id).toBe("Qwen3.5-9B-Q4_K_M");
    expect(data.data).toHaveLength(3);
    expect(data.object).toBe("list");
  });

  it("leaves the order alone when no model reports a status", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ id: "a" }, { id: "b" }] }),
    }) as any;

    const data = (await (await GET()).json()) as any;

    expect(data.data.map((m: any) => m.id)).toEqual(["a", "b"]);
  });

  it("does not consult /props when the server returns a real list", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ id: "a" }, { id: "b" }] }),
    }) as any;

    await GET();

    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  // A reverse proxy in front of the server can answer with an HTML error page.
  it("returns an empty list when the response is not JSON", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => {
        throw new SyntaxError("Unexpected token <");
      },
    }) as any;

    const res = await GET();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: [] });
  });

  it("returns 502 when the server cannot be reached at all", async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error("ECONNREFUSED")) as any;

    const res = await GET();

    expect(res.status).toBe(502);
    // Naming the URL is the whole point: "not responding" doesn't tell a user
    // running JobSync in Docker that 127.0.0.1 resolved to the container.
    expect((await res.json()).error).toContain(
      "http://127.0.0.1:8888/v1/models",
    );
  });
});
