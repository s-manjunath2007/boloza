import { describe, expect, it } from "vitest";
import { VAD_DEFAULTS, VoiceActivityDetector, type VadEvent } from "@/lib/vad";
import { SarvamSpeechProvider } from "@/lib/providers/stt/sarvam";

/**
 * Builds a level timeline at the recorder's 50 ms sampling rate. Each segment is
 * [durationMs, rms] — speech is modelled with syllable-like ripple so it isn't a flat line.
 */
function timeline(segments: Array<[number, number, "speech"?]>, stepMs = 50) {
  const out: Array<{ t: number; rms: number }> = [];
  let t = 0;
  for (const [dur, level, kind] of segments) {
    for (let x = 0; x < dur; x += stepMs, t += stepMs) {
      const ripple = kind === "speech" ? 0.6 + 0.4 * Math.abs(Math.sin(t / 90)) : 1;
      out.push({ t, rms: level * ripple });
    }
  }
  return out;
}

function run(frames: Array<{ t: number; rms: number }>, vad = new VoiceActivityDetector()) {
  const events: Array<{ event: VadEvent; t: number }> = [];
  for (const f of frames) {
    const e = vad.push(f.rms, f.t);
    if (e) events.push({ event: e, t: f.t });
    if (vad.state === "ended") break;
  }
  return { events, vad };
}

const QUIET_ROOM = 0.0006; // with the browser's noise suppression
const NOISY_STREET = 0.008;

describe("VoiceActivityDetector", () => {
  it("detects speech start and stops after the speaker finishes", () => {
    const { events } = run(timeline([[1000, QUIET_ROOM], [3000, 0.05, "speech"], [4000, QUIET_ROOM]]));
    expect(events.map((e) => e.event)).toEqual(["speech_start", "speech_end"]);
    const start = events[0].t, end = events[1].t;
    expect(start).toBeGreaterThanOrEqual(1000);
    expect(start).toBeLessThan(1400);
    // Ends ≈ endSilenceMs after the last speech (4000 ms), never before.
    expect(end).toBeGreaterThanOrEqual(4000 + VAD_DEFAULTS.endSilenceMs - 100);
    expect(end).toBeLessThan(4000 + VAD_DEFAULTS.endSilenceMs + 200);
  });

  it("does not cut off speech at natural pauses between phrases", () => {
    const frames = timeline([
      [600, QUIET_ROOM],
      [2000, 0.04, "speech"],
      [900, QUIET_ROOM], // breath / thinking pause
      [2500, 0.04, "speech"],
      [1400, QUIET_ROOM], // longer pause, still under endSilenceMs
      [1500, 0.04, "speech"],
      [3000, QUIET_ROOM],
    ]);
    const { events } = run(frames);
    expect(events.map((e) => e.event)).toEqual(["speech_start", "speech_end"]);
    expect(events[1].t).toBeGreaterThan(600 + 2000 + 900 + 2500 + 1400 + 1500); // after the last phrase
  });

  it("hears quiet speech in a quiet room", () => {
    const { events } = run(timeline([[800, QUIET_ROOM], [2500, 0.006, "speech"], [3000, QUIET_ROOM]]));
    expect(events.map((e) => e.event)).toEqual(["speech_start", "speech_end"]);
  });

  it("adapts to a noisy street: noise alone is not speech, speech over it is", () => {
    const noiseOnly = run(timeline([[12000, NOISY_STREET]]));
    expect(noiseOnly.events.map((e) => e.event)).toEqual(["no_speech"]);
    const withSpeech = run(timeline([[800, NOISY_STREET], [2500, 0.06, "speech"], [3000, NOISY_STREET]]));
    expect(withSpeech.events.map((e) => e.event)).toEqual(["speech_start", "speech_end"]);
  });

  it("calibrates correctly even when the speaker starts talking immediately", () => {
    const { events, vad } = run(timeline([[50, QUIET_ROOM], [3000, 0.05, "speech"], [3000, QUIET_ROOM]]));
    expect(events.map((e) => e.event)).toEqual(["speech_start", "speech_end"]);
    expect(vad.threshold).toBeLessThan(0.05);
  });

  it("ignores clicks and short bumps", () => {
    const { events } = run(timeline([[800, QUIET_ROOM], [100, 0.3], [800, QUIET_ROOM], [200, 0.3], [3000, QUIET_ROOM], [7000, QUIET_ROOM]]));
    // A 100 ms click never registers; a 200 ms bump briefly looks like speech, then is dismissed.
    expect(events.map((e) => e.event)).toEqual(["speech_start", "speech_cancel", "no_speech"]);
  });

  it("gives up waiting after the no-speech timeout (the recording is still checked, not discarded)", () => {
    const { events } = run(timeline([[11000, QUIET_ROOM]]));
    expect(events).toEqual([{ event: "no_speech", t: VAD_DEFAULTS.noSpeechTimeoutMs }]);
  });

  it("uses elapsed time, so slow or jittery timers on low-end phones give the same decisions", () => {
    const fast = run(timeline([[800, QUIET_ROOM], [3000, 0.05, "speech"], [3000, QUIET_ROOM]], 50)).events;
    const slow = run(timeline([[800, QUIET_ROOM], [3000, 0.05, "speech"], [3000, QUIET_ROOM]], 120)).events;
    expect(slow.map((e) => e.event)).toEqual(fast.map((e) => e.event));
    expect(Math.abs(slow[1].t - fast[1].t)).toBeLessThan(250);
  });

  it("ignores invalid input and does nothing once ended", () => {
    const vad = new VoiceActivityDetector();
    expect(vad.push(Number.NaN, 500)).toBeNull();
    run(timeline([[11000, QUIET_ROOM]]), vad);
    expect(vad.state).toBe("ended");
    expect(vad.push(0.5, 20000)).toBeNull();
  });
});

describe("automatic language detection", () => {
  const sarvam = (body: unknown) =>
    new SarvamSpeechProvider({
      apiKey: "k", model: "saaras:v4", mode: "codemix", baseUrl: "https://sarvam.test", timeoutMs: 500,
      fetchImpl: (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch,
    });
  const clip = new Blob([new Uint8Array(8)], { type: "audio/webm;codecs=opus" });

  it.each([
    ["kn-IN", "kn"],
    ["te-IN", "te"],
    ["hi-IN", "hi"],
    ["en-IN", "en"],
  ] as const)("maps Sarvam's %s to %s with its confidence", async (code, lang) => {
    const out = await sarvam({ transcript: "x", language_code: code, language_probability: 0.97 }).transcribe(clip, "r.webm", "auto");
    expect(out.language).toBe(lang);
    expect(out.confidence).toBe(0.97);
  });

  it("keeps code-mixed transcripts as returned (e.g. Kannada with English words)", async () => {
    const text = "ನಮ್ಮ area-ದಲ್ಲಿ street light ಕೆಲಸ ಮಾಡ್ತಿಲ್ಲ";
    const out = await sarvam({ transcript: text, language_code: "kn-IN", language_probability: 1 }).transcribe(clip, "r.webm", "auto");
    expect(out).toMatchObject({ transcript: text, language: "kn" });
  });

  it("reports an unsupported or missing language as unknown rather than guessing", async () => {
    expect((await sarvam({ transcript: "x", language_code: "ta-IN" }).transcribe(clip, "r.webm", "auto")).language).toBeNull();
    const none = await sarvam({ transcript: "x" }).transcribe(clip, "r.webm", "auto");
    expect(none).toMatchObject({ language: null, confidence: null });
  });
});
