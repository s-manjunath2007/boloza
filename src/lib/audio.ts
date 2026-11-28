/**
 * Audio helpers shared by the browser recorder and the transcription route. Everything here is
 * pure (no DOM, no network), so the voice pipeline's decisions can be unit-tested.
 */

/* ------------------------------ MIME types ------------------------------ */

/**
 * Container types the speech service accepts, keyed by the base MIME type a browser may report.
 * Browsers label recordings with codec parameters ("audio/webm;codecs=opus" in Chrome and Android
 * Chrome); Sarvam rejects any type with parameters (HTTP 400), so only the bare type is ever sent.
 */
const STT_TYPES: Record<string, { mime: string; ext: string }> = {
  "audio/webm": { mime: "audio/webm", ext: "webm" },
  "video/webm": { mime: "audio/webm", ext: "webm" }, // some Android builds label audio-only WebM as video
  "audio/ogg": { mime: "audio/ogg", ext: "ogg" },
  "audio/opus": { mime: "audio/opus", ext: "opus" },
  "audio/mp4": { mime: "audio/mp4", ext: "m4a" }, // Safari / iOS
  "audio/x-m4a": { mime: "audio/x-m4a", ext: "m4a" },
  "audio/m4a": { mime: "audio/x-m4a", ext: "m4a" },
  "audio/aac": { mime: "audio/aac", ext: "aac" },
  "audio/mpeg": { mime: "audio/mpeg", ext: "mp3" },
  "audio/mp3": { mime: "audio/mpeg", ext: "mp3" },
  "audio/wav": { mime: "audio/wav", ext: "wav" },
  "audio/x-wav": { mime: "audio/wav", ext: "wav" },
  "audio/wave": { mime: "audio/wav", ext: "wav" },
};

/** Maps a browser-reported type ("audio/webm;codecs=opus") to a type the speech service accepts. */
export function sttAudioType(type: string | null | undefined): { mime: string; ext: string } | null {
  const base = (type ?? "").split(";")[0].trim().toLowerCase();
  return STT_TYPES[base] ?? null;
}

/* ----------------------------- signal checks ---------------------------- */

/**
 * Below this frame RMS (≈ −54 dBFS) the input is effectively digital silence: a muted or
 * disconnected microphone. Quiet but real speech sits far above it (≈ −45 to −25 dBFS); the old
 * threshold of 0.012 (≈ −38 dBFS) discarded quiet speech that the speech service transcribes fine.
 */
export const SILENCE_RMS = 0.002;
/** Recordings shorter than this are almost always an accidental double tap. */
export const MIN_RECORDING_MS = 700;

/** Root-mean-square level of one block of samples (−1…1). */
export function frameRms(samples: ArrayLike<number>): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / samples.length);
}

/**
 * Zero-crossing rate: the share of adjacent samples whose sign differs (0–1). Voiced speech is
 * low (≈0.01–0.15 at 48 kHz); broadband noise such as wind or traffic hiss is high (≈0.3–0.5).
 */
export function zeroCrossingRate(samples: ArrayLike<number>): number {
  if (samples.length < 2) return 0;
  let crossings = 0;
  for (let i = 1; i < samples.length; i++) if ((samples[i - 1] >= 0) !== (samples[i] >= 0)) crossings++;
  return crossings / (samples.length - 1);
}

export interface CaptureSummary {
  /** Length of the recording in milliseconds. */
  durationMs: number;
  /** Size of the encoded recording in bytes. */
  bytes: number;
  /** Highest frame RMS the level meter measured, or null if no level was measured. */
  peakRms: number | null;
  /** Whether the level meter's AudioContext was actually running (a suspended one reads zeros). */
  meterRunning: boolean;
}

export type CaptureVerdict = "ok" | "empty" | "too_short" | "silent";

/**
 * Decides what to do with a finished recording. A recording is only rejected locally when the
 * evidence is unambiguous; anything uncertain is sent to the speech service, whose empty transcript
 * produces an honest "no speech heard" message. A level meter that never ran proves nothing, so it
 * can never mark a recording as silent.
 */
export function classifyCapture(s: CaptureSummary): CaptureVerdict {
  if (s.bytes <= 0) return "empty";
  if (s.durationMs < MIN_RECORDING_MS) return "too_short";
  if (s.meterRunning && s.peakRms !== null && s.peakRms < SILENCE_RMS) return "silent";
  return "ok";
}

/* ------------------------------ mic errors ------------------------------ */

export type MicError = "denied" | "nodevice" | "busy" | "unsupported" | "insecure";

/** Maps a getUserMedia rejection to a message the citizen can act on. */
export function micErrorFromException(err: unknown): MicError {
  const name = (err as { name?: string } | null)?.name ?? "";
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
      return "denied";
    case "SecurityError":
      return "insecure";
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
      return "nodevice";
    case "NotReadableError":
    case "TrackStartError":
    case "AbortError":
      // Windows and Android report this when another app (a call, a recorder) holds the microphone.
      return "busy";
    default:
      return "unsupported";
  }
}

/* --------------------------- transcription errors --------------------------- */

export type TranscribeFailure = "no_speech" | "rate_limited" | "network" | "too_large" | "failed";

/** Maps a /api/transcribe failure (HTTP status + error code) to what the citizen should be told. */
export function transcribeFailure(status: number | null, code: string | null | undefined): TranscribeFailure {
  if (status === null) return "network";
  if (code === "empty_transcript" || code === "no_audio") return "no_speech";
  if (status === 429 || code === "rate_limited" || code === "speech_rate_limited") return "rate_limited";
  if (status === 413 || code === "audio_too_large") return "too_large";
  return "failed";
}
