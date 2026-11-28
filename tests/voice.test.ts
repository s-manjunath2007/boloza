import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  classifyCapture,
  frameRms,
  micErrorFromException,
  MIN_RECORDING_MS,
  SILENCE_RMS,
  sttAudioType,
  transcribeFailure,
} from "@/lib/audio";
import { SarvamSpeechProvider } from "@/lib/providers/stt/sarvam";
import { ProviderError, providerFetch } from "@/lib/providers/http";

/* -------------------------------------------------------------------------- */
/* MIME normalisation — the cause of every Chrome / Android Chrome failure     */
/* -------------------------------------------------------------------------- */

describe("sttAudioType", () => {
  it("strips codec parameters that Sarvam rejects", () => {
    expect(sttAudioType("audio/webm;codecs=opus")).toEqual({ mime: "audio/webm", ext: "webm" });
    expect(sttAudioType("audio/webm; codecs=\"opus\"")).toEqual({ mime: "audio/webm", ext: "webm" });
    expect(sttAudioType("AUDIO/OGG;codecs=opus")).toEqual({ mime: "audio/ogg", ext: "ogg" });
  });

  it("maps Safari, Android and file uploads to accepted types", () => {
    expect(sttAudioType("audio/mp4")).toEqual({ mime: "audio/mp4", ext: "m4a" });
    expect(sttAudioType("audio/mp4;codecs=mp4a.40.2")).toEqual({ mime: "audio/mp4", ext: "m4a" });
    expect(sttAudioType("video/webm;codecs=opus")).toEqual({ mime: "audio/webm", ext: "webm" });
    expect(sttAudioType("audio/x-wav")).toEqual({ mime: "audio/wav", ext: "wav" });
    expect(sttAudioType("audio/mp3")).toEqual({ mime: "audio/mpeg", ext: "mp3" });
  });

  it("refuses non-audio and empty types", () => {
    expect(sttAudioType("text/html")).toBeNull();
    expect(sttAudioType("image/png")).toBeNull();
    expect(sttAudioType("")).toBeNull();
    expect(sttAudioType(undefined)).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */
/* Local silence check                                                         */
/* -------------------------------------------------------------------------- */

/** A frame of a sine wave at a given amplitude — stands in for a frame of real microphone input. */
const tone = (amplitude: number, n = 1024) => Float32Array.from({ length: n }, (_, i) => amplitude * Math.sin((2 * Math.PI * 220 * i) / 48000));

describe("frameRms", () => {
  it("measures the RMS of a frame", () => {
    expect(frameRms(new Float32Array(1024))).toBe(0);
    expect(frameRms([])).toBe(0);
    // RMS of a sine is amplitude / √2.
    expect(frameRms(tone(0.5, 48000))).toBeCloseTo(0.5 / Math.SQRT2, 3);
  });
});

describe("classifyCapture", () => {
  const ok = { durationMs: 4000, bytes: 20000, meterRunning: true };

  it("keeps quiet speech that the old 0.012 threshold discarded (regression)", () => {
    // Measured in Chrome: the Kannada test clip at −34 dB and −40 dB peaks at ≈0.009 / ≈0.0045
    // frame RMS. Sarvam transcribed both correctly; the old check called them silent.
    expect(classifyCapture({ ...ok, peakRms: 0.009 })).toBe("ok");
    expect(classifyCapture({ ...ok, peakRms: 0.0045 })).toBe("ok");
    expect(classifyCapture({ ...ok, peakRms: frameRms(tone(0.006)) })).toBe("ok");
  });

  it("flags a muted or dead microphone as silent", () => {
    expect(classifyCapture({ ...ok, peakRms: 0 })).toBe("silent");
    expect(classifyCapture({ ...ok, peakRms: SILENCE_RMS / 2 })).toBe("silent");
  });

  it("never calls a recording silent when the level meter did not run", () => {
    // A suspended AudioContext reads all zeros; that proves nothing about the recording.
    expect(classifyCapture({ ...ok, peakRms: 0, meterRunning: false })).toBe("ok");
    expect(classifyCapture({ ...ok, peakRms: null, meterRunning: false })).toBe("ok");
  });

  it("rejects empty and accidental recordings", () => {
    expect(classifyCapture({ ...ok, bytes: 0, peakRms: 0.1 })).toBe("empty");
    expect(classifyCapture({ ...ok, durationMs: MIN_RECORDING_MS - 1, peakRms: 0.1 })).toBe("too_short");
  });

  it("does not stop normal speech of any length up to the 30 s limit", () => {
    for (const durationMs of [MIN_RECORDING_MS, 3000, 15000, 30000]) {
      expect(classifyCapture({ ...ok, durationMs, peakRms: 0.05 })).toBe("ok");
    }
  });
});

/* -------------------------------------------------------------------------- */
/* Error mapping                                                               */
/* -------------------------------------------------------------------------- */

describe("micErrorFromException", () => {
  const err = (name: string) => Object.assign(new Error(name), { name });
  it("maps getUserMedia failures to actionable messages", () => {
    expect(micErrorFromException(err("NotAllowedError"))).toBe("denied");
    expect(micErrorFromException(err("PermissionDeniedError"))).toBe("denied");
    expect(micErrorFromException(err("NotFoundError"))).toBe("nodevice");
    expect(micErrorFromException(err("OverconstrainedError"))).toBe("nodevice");
    expect(micErrorFromException(err("NotReadableError"))).toBe("busy");
    expect(micErrorFromException(err("AbortError"))).toBe("busy");
    expect(micErrorFromException(err("SecurityError"))).toBe("insecure");
    expect(micErrorFromException(err("TypeError"))).toBe("unsupported");
    expect(micErrorFromException(null)).toBe("unsupported");
  });
});

describe("transcribeFailure", () => {
  it("distinguishes network, empty speech, rate limits and STT failures", () => {
    expect(transcribeFailure(null, null)).toBe("network");
    expect(transcribeFailure(422, "empty_transcript")).toBe("no_speech");
    expect(transcribeFailure(429, "rate_limited")).toBe("rate_limited");
    expect(transcribeFailure(429, "speech_rate_limited")).toBe("rate_limited");
    expect(transcribeFailure(413, "audio_too_large")).toBe("too_large");
    expect(transcribeFailure(502, "speech_invalid_input")).toBe("failed");
    expect(transcribeFailure(504, "speech_timeout")).toBe("failed");
  });
});

/* -------------------------------------------------------------------------- */
/* Sarvam request                                                              */
/* -------------------------------------------------------------------------- */

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const sarvam = (fetchImpl: typeof fetch) =>
  new SarvamSpeechProvider({ apiKey: "secret-test-key", model: "saaras:v4", mode: "codemix", baseUrl: "https://sarvam.test", timeoutMs: 500, fetchImpl });

describe("Sarvam upload format", () => {
  const sent = async (blob: Blob, filename: string) => {
    const f = vi.fn(async (_u: string | URL | Request, _i?: RequestInit) => json({ transcript: "ನಮಸ್ಕಾರ", language_code: "kn-IN" }));
    await sarvam(f as unknown as typeof fetch).transcribe(blob, filename, "auto");
    const form = f.mock.calls[0][1]!.body as FormData;
    return { file: form.get("file") as File, form };
  };

  it("sends Chrome's WebM-Opus recording as plain audio/webm with the bytes intact", async () => {
    const bytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]);
    const { file, form } = await sent(new Blob([bytes], { type: "audio/webm;codecs=opus" }), "recording.webm");
    expect(file.type).toBe("audio/webm");
    expect(file.name).toBe("recording.webm");
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes);
    expect(form.get("language_code")).toBe("unknown"); // automatic language detection preserved
    expect(form.get("mode")).toBe("codemix");
  });

  it("sends Safari's MP4 recording as audio/mp4", async () => {
    const { file } = await sent(new Blob([new Uint8Array(8)], { type: "audio/mp4;codecs=mp4a.40.2" }), "recording.m4a");
    expect(file.type).toBe("audio/mp4");
  });

  it("falls back to the file extension when the browser gives no type", async () => {
    const { file } = await sent(new Blob([new Uint8Array(8)]), "recording.webm");
    expect(file.type).toBe("audio/webm");
  });

  it("refuses non-audio uploads without calling Sarvam", async () => {
    const f = vi.fn();
    await expect(sarvam(f as unknown as typeof fetch).transcribe(new Blob(["<html>"], { type: "text/html" }), "x.html", "auto")).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(f).not.toHaveBeenCalled();
  });

  it("keeps Sarvam's explanation of a rejected file for the server log, without the API key", async () => {
    const f = vi.fn(async () => json({ error: { message: "Invalid file type: audio/foo.", code: "invalid_request_error" } }, 400));
    const err = (await providerFetch("https://sarvam.test/speech-to-text", { method: "POST", headers: { "api-subscription-key": "secret-test-key" } }, {
      provider: "Sarvam AI",
      timeoutMs: 500,
      fetchImpl: f as unknown as typeof fetch,
    }).catch((e) => e)) as ProviderError;
    expect(err.code).toBe("invalid_input");
    expect(err.message).toContain("Invalid file type");
    expect(err.message).not.toContain("secret-test-key");
  });
});

/* -------------------------------------------------------------------------- */
/* /api/transcribe route                                                       */
/* -------------------------------------------------------------------------- */

const transcribeMock = vi.fn();
vi.mock("@/lib/providers", () => ({
  getSpeechProvider: () => ({ name: "Sarvam AI", transcribe: transcribeMock }),
}));

describe("POST /api/transcribe", () => {
  let POST: (req: Request) => Promise<Response>;
  beforeEach(async () => {
    transcribeMock.mockReset();
    ({ POST } = await import("@/app/api/transcribe/route"));
  });

  const upload = (blob: Blob, language = "auto") => {
    const fd = new FormData();
    fd.append("audio", blob, "recording");
    fd.append("language", language);
    return POST(new Request("http://localhost/api/transcribe", { method: "POST", body: fd, headers: { "x-forwarded-for": `10.0.0.${Math.floor(Math.random() * 250)}` } }));
  };

  it("accepts Chrome's codec-labelled WebM and returns the detected language", async () => {
    transcribeMock.mockResolvedValue({ transcript: "ಜಯನಗರದಲ್ಲಿ ಗುಂಡಿ", language: "kn", provider: "Sarvam AI" });
    const res = await upload(new Blob([new Uint8Array(64)], { type: "audio/webm;codecs=opus" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ transcript: "ಜಯನಗರದಲ್ಲಿ ಗುಂಡಿ", language: "kn", provider: "Sarvam AI" });
    expect(transcribeMock.mock.calls[0][1]).toBe("recording.webm");
    expect(transcribeMock.mock.calls[0][2]).toBe("auto");
  });

  it("reports an empty transcript as 'no speech', never as success", async () => {
    transcribeMock.mockResolvedValue({ transcript: "", language: null, provider: "Sarvam AI" });
    const res = await upload(new Blob([new Uint8Array(64)], { type: "audio/webm" }));
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("empty_transcript");
  });

  it("reports an STT failure with a specific code", async () => {
    transcribeMock.mockRejectedValue(new ProviderError("invalid_input", "Sarvam AI", "Sarvam AI could not accept the request (HTTP 400)."));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await upload(new Blob([new Uint8Array(64)], { type: "audio/webm" }));
    expect(res.status).toBe(502);
    expect((await res.json()).error.code).toBe("speech_invalid_input");
    spy.mockRestore();
  });

  it("rejects empty uploads and non-audio files before calling Sarvam", async () => {
    expect((await upload(new Blob([], { type: "audio/webm" }))).status).toBe(400);
    expect((await upload(new Blob(["x"], { type: "text/plain" }))).status).toBe(415);
    expect(transcribeMock).not.toHaveBeenCalled();
  });
});
