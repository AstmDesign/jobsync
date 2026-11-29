import { auth } from "@/auth";
import { NextResponse } from "next/server";
import { resolveApiKey } from "@/lib/api-key-resolver";
import { normalizeLlamaBaseUrl } from "@/lib/ai/provider-registry.server";
import { APP_CONSTANTS } from "@/lib/constants";
import { log } from "@/lib/telemetry";

// llama.cpp's llama-server reports the weights it was started with at /props
// (server root, not under /v1), as a filesystem path. Older builds answer
// /v1/models with an empty list or a 404, so this is the fallback that makes
// the picker self-populating instead of making the user type a name.
//
// The id llama-server accepts in a chat request is the full path it reports,
// but it also ignores the field entirely — it only ever has one model loaded —
// so the basename is both safe to send and far more readable in a dropdown.
async function detectModelFromProps(
  baseUrl: string,
): Promise<string | undefined> {
  // Strip the /v1 the OpenAI surface needs; /props sits above it.
  const root = baseUrl.replace(/\/v\d+$/, "");
  try {
    const res = await fetch(`${root}/props`, {
      signal: AbortSignal.timeout(APP_CONSTANTS.AI_OLLAMA_LIST_TIMEOUT_MS),
    });
    if (!res.ok) return undefined;
    const props = await res.json();
    const path: string | undefined =
      props?.model_path ?? props?.default_generation_settings?.model;
    if (typeof path !== "string" || !path) return undefined;
    return path.split(/[\\/]/).pop() || undefined;
  } catch {
    // /props is llama.cpp-specific; every other runtime 404s or refuses here.
    return undefined;
  }
}

// GET /v1/models on a local OpenAI-compatible server. Unlike the hosted
// providers, a missing or unimplemented model list is not an error here:
// llama.cpp's llama-server and some vLLM builds answer 404 while serving
// /v1/chat/completions perfectly well. In that case the picker falls back to
// manual model entry (allowManualModel on the registry entry), so this route
// returns an empty list with 200 rather than surfacing a failure the user
// cannot act on. Only "nothing answered at all" is reported as 502.
export async function GET() {
  // Hoisted so the failure path can name the URL it actually tried. Without
  // it the message is unactionable: the most common cause is a containerised
  // app resolving 127.0.0.1 to itself rather than to the host.
  let attemptedUrl = "";
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const credential = await resolveApiKey(session.user.id, "llama");
    if (!credential) {
      return NextResponse.json(
        {
          error:
            "No base URL configured for the local Llama server. Add it in API Keys settings.",
        },
        { status: 401 },
      );
    }

    const baseUrl = normalizeLlamaBaseUrl(credential);
    attemptedUrl = `${baseUrl}/models`;
    const response = await fetch(attemptedUrl, {
      signal: AbortSignal.timeout(APP_CONSTANTS.AI_OLLAMA_LIST_TIMEOUT_MS),
    });

    if (!response.ok) {
      log.warn("Llama models endpoint not available", {
        provider: "llama",
        status: response.status,
      });
      const detected = await detectModelFromProps(baseUrl);
      return NextResponse.json({
        data: detected ? [{ id: detected }] : [],
      });
    }

    // A reachable server can still answer with something that isn't JSON
    // (an HTML error page from a reverse proxy, say). Treat that the same as
    // "no list available" rather than throwing.
    let payload: any;
    try {
      payload = await response.json();
    } catch {
      payload = undefined;
    }

    // An empty list is as useless to the picker as no list at all — some
    // llama.cpp builds answer 200 with {"data":[]} — so both go to /props.
    if (!payload?.data?.length) {
      const detected = await detectModelFromProps(baseUrl);
      return NextResponse.json({
        data: detected ? [{ id: detected }] : (payload?.data ?? []),
      });
    }

    // llama.cpp's router lists every model in its models_dir and marks which
    // one is resident (status.value === "loaded"). Asking for an unloaded one
    // works — the router swaps it in — but that is a multi-minute stall on a
    // large quant, so the resident model goes to the top of the picker.
    // Plain llama-server and LM Studio have no status field; the sort is a
    // no-op there.
    const loadedFirst = [...payload.data].sort((a: any, b: any) => {
      const score = (m: any) => (m?.status?.value === "loaded" ? 0 : 1);
      return score(a) - score(b);
    });

    return NextResponse.json({ ...payload, data: loadedFirst });
  } catch (error) {
    log.warn("Llama server unreachable", {
      provider: "llama",
      url: attemptedUrl,
      error: String(error),
    });
    return NextResponse.json(
      {
        error: attemptedUrl
          ? `Cannot reach the Llama server at ${attemptedUrl}. If JobSync runs in Docker, 127.0.0.1 is the container — use host.docker.internal or the machine's LAN IP.`
          : "Cannot connect to the local Llama server",
      },
      { status: 502 },
    );
  }
}
