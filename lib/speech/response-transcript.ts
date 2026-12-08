export function usableResponseText(value: string): string {
  const text = value.trim();
  if (text.startsWith("[Spoken response recorded") || !/[\p{L}\p{N}]/u.test(text)) return "";
  return text;
}

export async function resolveResponseTranscript(
  recording: Blob,
  localeTag: string,
  browserTranscript: string,
  request: typeof fetch = fetch,
  forceTranscription = false,
): Promise<string> {
  const existing = usableResponseText(browserTranscript);
  if (existing && !forceTranscription) return existing;

  const type = recording.type.split(";")[0];
  const extension = type === "audio/mp4" ? "mp4" : type === "audio/ogg" ? "ogg" : type === "audio/wav" ? "wav" : type === "audio/mpeg" ? "mp3" : "webm";
  const form = new FormData();
  form.append("audio", recording, `response.${extension}`);
  form.append("localeTag", localeTag);
  const response = await request("/api/transcription", { method: "POST", body: form });
  let result: { text?: unknown; error?: unknown } = {};
  try { result = await response.json() as typeof result; } catch { /* Hosting errors may not contain JSON. */ }
  if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "The recording could not be transcribed. Please try again.");
  const text = typeof result.text === "string" ? usableResponseText(result.text) : "";
  if (!text) throw new Error("No words could be transcribed from this recording. Replay it, then try recording again or type your response.");
  if (text.length > 4000) throw new Error("The transcript is too long. Please shorten it to 4,000 characters before sending.");
  return text;
}
