import { NextResponse } from "next/server";
import { getCreateAIConfig } from "@/lib/createai/runtime-env";
import { listLanguagePackDefinitions } from "@/lib/language-packs/registry";

const MAX_AUDIO_BYTES = 3 * 1024 * 1024;
const allowedAudioTypes = new Set([
  "audio/webm", "audio/mp4", "audio/mpeg", "audio/mp3", "audio/m4a", "audio/x-m4a",
  "audio/wav", "audio/x-wav", "audio/ogg", "audio/flac", "audio/x-flac",
]);
const requestWindows = new Map<string, { count: number; resetAt: number }>();

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try { return new URL(origin).origin === new URL(request.url).origin; }
  catch { return false; }
}

function withinRateLimit(request: Request): boolean {
  const key = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const now = Date.now();
  const current = requestWindows.get(key);
  if (!current || current.resetAt <= now) {
    for (const [address, window] of requestWindows) {
      if (window.resetAt <= now) requestWindows.delete(address);
    }
    if (requestWindows.size >= 1_000) return false;
    requestWindows.set(key, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (current.count >= 30) return false;
  current.count += 1;
  return true;
}

function encodeAudio(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

const json = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, {
  status,
  headers: { "cache-control": "no-store" },
});

export async function POST(request: Request) {
  if (!sameOrigin(request)) return json({ error: "Cross-origin transcription requests are not allowed." }, 403);
  if (!withinRateLimit(request)) return json({ error: "Too many transcription requests. Please wait a moment and try again." }, 429);

  const { token, baseUrl } = getCreateAIConfig();
  if (!token) return json({ error: "Audio transcription is not configured. Please use a browser with speech recognition or contact support." }, 503);

  const contentLength = Number(request.headers.get("content-length"));
  if (contentLength > MAX_AUDIO_BYTES + 64 * 1024) return json({ error: "This recording is too large to transcribe. Please record a shorter response (up to 3 MB)." }, 413);

  let data: FormData;
  try { data = await request.formData(); }
  catch { return json({ error: "A valid audio upload is required. Please try recording again." }, 400); }

  const file = data.get("audio");
  const localeTag = data.get("localeTag");
  const language = typeof localeTag === "string"
    ? listLanguagePackDefinitions().find((definition) => definition.pack.localeTag === localeTag)?.pack
    : undefined;
  if (!language) return json({ error: "Choose a supported practice language before sending your recording." }, 400);
  if (!(file instanceof File)) return json({ error: "An audio recording is required. Please record your response again." }, 400);
  const contentType = file.type.toLowerCase().split(";")[0].trim();
  if (!allowedAudioTypes.has(contentType)) return json({ error: "This audio format is not supported. Please record again in a supported browser." }, 400);
  if (!file.size) return json({ error: "The recording is empty. Please record your response again." }, 400);
  if (file.size > MAX_AUDIO_BYTES) return json({ error: "This recording is too large to transcribe. Please record a shorter response (up to 3 MB)." }, 413);

  try {
    const audio = encodeAudio(new Uint8Array(await file.arrayBuffer()));
    // CreateAI's audio recipe accepts a data URI and returns the transcript in response.
    // https://docs.aiml.asu.edu/recipes/transcribe-and-summarize
    const upstream = await fetch(`${baseUrl}/query`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        action: "query",
        endpoint: "audio",
        request_source: "override_params",
        query: `Transcribe this recording. The language is ${language.displayName}. Preserve the spoken words in their original language; do not translate or add commentary.`,
        audio_file: `data:${contentType};base64,${audio}`,
        model_provider: "openai",
        model_name: "whisper-1",
        model_params: {},
        enable_search: false,
        enable_history: false,
        response_format: { type: "json" },
      }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!upstream.ok) {
      console.error("[Beyond Hello] CreateAI transcription request failed", { status: upstream.status });
      return json({ error: "Audio transcription is temporarily unavailable. Your response has not been sent; please try again." }, 502);
    }

    const payload: unknown = await upstream.json();
    if (!payload || typeof payload !== "object" || !("response" in payload) || typeof payload.response !== "string") {
      console.error("[Beyond Hello] CreateAI returned an unsupported transcription response");
      return json({ error: "The recording could not be transcribed. Your response has not been sent; please try again." }, 502);
    }
    const text = payload.response.trim();
    if (!text) return json({ error: "No speech was detected. Please check your microphone and record your response again." }, 422);
    return json({ text });
  } catch (error) {
    const name = error instanceof Error ? error.name : "UnknownError";
    console.error("[Beyond Hello] CreateAI transcription request could not complete", { name });
    return json({ error: name === "TimeoutError" || name === "AbortError"
      ? "Audio transcription took too long. Your response has not been sent; please try again."
      : "Audio transcription is temporarily unavailable. Your response has not been sent; please try again." }, 502);
  }
}
