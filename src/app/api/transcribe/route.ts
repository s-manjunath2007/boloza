import { NextResponse } from "next/server";
import { getSpeechProvider } from "@/lib/providers";
import { ProviderError } from "@/lib/providers/http";
import { isLangChoice } from "@/lib/languages";
import { apiError, sameOrigin } from "@/lib/api";
import { limitRequest } from "@/lib/ratelimit";
import { config } from "@/lib/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_AUDIO_BYTES = 3 * 1024 * 1024; // ~30 s of opus is far below this
const AUDIO_TYPES = /^audio\/(webm|ogg|mp4|mpeg|wav|x-wav|aac|x-m4a)(;.*)?$/;

export async function POST(req: Request) {
  if (!sameOrigin(req)) return apiError(403, "forbidden", "Cross-site request blocked.");
  const provider = getSpeechProvider();
  if (!provider) {
    return apiError(503, "speech_not_configured", "Voice transcription is not configured on this server. Please type your description.");
  }
  const rl = limitRequest(req, "stt", null, config.rateLimitPerMinute);
  if (!rl.ok) return apiError(429, "rate_limited", "Too many requests. Please wait a moment.", { "Retry-After": String(rl.retryAfterSec) });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return apiError(400, "invalid_request", "Expected an audio upload.");
  }
  const audio = form.get("audio");
  const language = form.get("language");
  if (!(audio instanceof Blob) || audio.size === 0) return apiError(400, "no_audio", "No audio was received.");
  if (audio.size > MAX_AUDIO_BYTES) return apiError(413, "audio_too_large", "The recording is too long. Keep it under 30 seconds.");
  if (!AUDIO_TYPES.test(audio.type)) return apiError(415, "unsupported_audio", "This audio format is not supported.");
  if (!isLangChoice(language)) return apiError(400, "invalid_language", "Unsupported language.");

  const ext = audio.type.includes("ogg") ? "ogg" : audio.type.includes("mp4") || audio.type.includes("m4a") ? "m4a" : audio.type.includes("wav") ? "wav" : "webm";
  try {
    const result = await provider.transcribe(audio, `recording.${ext}`, language);
    if (!result.transcript) return apiError(422, "empty_transcript", "We couldn't hear any speech. Try again closer to the microphone.");
    return NextResponse.json(result);
  } catch (err) {
    const code = err instanceof ProviderError ? err.code : "unavailable";
    console.error(`[transcribe] ${provider.name} failed: ${code}`);
    const status = code === "rate_limited" ? 429 : code === "timeout" ? 504 : 502;
    return apiError(status, `speech_${code}`, "Transcription failed. Try again, or type your description.");
  }
}
