/**
 * Voice activity detection for the recorder: decides when the citizen starts speaking and when
 * they have finished, so recording can stop on its own.
 *
 * Energy-based with an adaptive noise floor — no model download, a few multiplications per 50 ms
 * frame, so it runs on low-end Android phones. It works on frame RMS values from the Web Audio
 * level meter and real elapsed time (not frame counts), so timer jitter on slow devices doesn't
 * change its decisions.
 *
 * It only ever *stops* a recording; it never discards one. Whatever was recorded still goes
 * through `classifyCapture` and the speech service, so a wrong VAD decision can at worst end a
 * recording early — and the generous end-of-speech pause makes that unlikely for normal speech.
 */

export interface VadOptions {
  /** Ignore the first part of the recording for decisions; it is used to measure background noise. */
  calibrationMs: number;
  /** Sound must stay above the threshold this long to count as speech (rejects clicks and taps). */
  startMs: number;
  /** Silence after speech that ends the recording. Natural pauses between phrases are shorter. */
  endSilenceMs: number;
  /** Bursts of "speech" shorter than this (a cough, a bump) don't count as an utterance. */
  minSpeechMs: number;
  /** Stop if no speech starts within this time. The recording is still checked and transcribed. */
  noSpeechTimeoutMs: number;
  /** Speech threshold = noise floor × this, clamped to [minThreshold, maxThreshold]. */
  floorMultiplier: number;
  minThreshold: number;
  maxThreshold: number;
  /** Once speaking, the level may drop to this fraction of the threshold before it counts as silence. */
  release: number;
  /**
   * Frames whose zero-crossing rate is above this are treated as noise when deciding whether
   * speech has *started* (white noise ≈0.5, voiced speech ≈0.01–0.15). Once speech has started,
   * only the level matters, so fricatives ("s", "sh") never end a recording early.
   */
  maxStartZcr: number;
}

export const VAD_DEFAULTS: VadOptions = {
  calibrationMs: 300,
  startMs: 150,
  endSilenceMs: 1800,
  minSpeechMs: 350,
  noSpeechTimeoutMs: 10_000,
  floorMultiplier: 3,
  // Quiet speech is ≈0.004–0.02 RMS; a muted mic is <0.002. Low enough to hear soft voices,
  // high enough that a quiet room (with the browser's noise suppression) stays below it.
  minThreshold: 0.0025,
  // In a very noisy street the floor-relative threshold could exceed normal speech; cap it.
  maxThreshold: 0.03,
  release: 0.6,
  maxStartZcr: 0.35,
};

export type VadState = "waiting" | "speaking" | "ended";
/** speech_cancel: what looked like speech was a short noise burst — back to waiting. */
export type VadEvent = "speech_start" | "speech_cancel" | "speech_end" | "no_speech";

export class VoiceActivityDetector {
  readonly opts: VadOptions;
  state: VadState = "waiting";
  /** Current background-noise estimate (frame RMS). */
  floor: number | null = null;
  private calibration: number[] = [];
  private aboveSince: number | null = null;
  private speechStartedAt = 0;
  private lastVoiceAt = 0;

  constructor(opts: Partial<VadOptions> = {}) {
    this.opts = { ...VAD_DEFAULTS, ...opts };
  }

  get threshold(): number {
    const { floorMultiplier, minThreshold, maxThreshold } = this.opts;
    return Math.min(maxThreshold, Math.max(minThreshold, (this.floor ?? 0) * floorMultiplier));
  }

  /**
   * Feeds one level measurement. `rms` is the frame RMS (0–1); `tMs` is the time since recording
   * started; `zcr` (optional) is the frame's zero-crossing rate. Returns an event when the state changes.
   */
  push(rms: number, tMs: number, zcr?: number): VadEvent | null {
    if (this.state === "ended" || !Number.isFinite(rms)) return null;
    const o = this.opts;

    // 1. Calibrate the noise floor from the opening frames (low percentile, so someone who starts
    //    talking immediately doesn't raise the floor to their own voice).
    if (tMs < o.calibrationMs) {
      this.calibration.push(rms);
      return null;
    }
    if (this.floor === null) {
      const sorted = [...this.calibration].sort((a, b) => a - b);
      this.floor = sorted.length ? sorted[Math.floor(sorted.length * 0.3)] : rms;
    }

    const threshold = this.threshold;

    if (this.state === "waiting") {
      const voiced = rms >= threshold && (zcr === undefined || zcr <= o.maxStartZcr);
      if (voiced) {
        this.aboveSince ??= tMs;
        if (tMs - this.aboveSince >= o.startMs) {
          this.state = "speaking";
          this.speechStartedAt = this.aboveSince;
          this.lastVoiceAt = tMs;
          return "speech_start";
        }
      } else {
        this.aboveSince = null;
        // Track the background: fall quickly, rise slowly (so speech never drags it up much).
        this.floor = rms < this.floor ? this.floor * 0.7 + rms * 0.3 : this.floor * 0.98 + rms * 0.02;
      }
      if (tMs >= o.noSpeechTimeoutMs) {
        this.state = "ended";
        return "no_speech";
      }
      return null;
    }

    // speaking
    if (rms >= threshold * o.release) {
      this.lastVoiceAt = tMs;
      return null;
    }
    if (tMs - this.lastVoiceAt >= o.endSilenceMs) {
      if (this.lastVoiceAt - this.speechStartedAt < o.minSpeechMs) {
        // That was a noise burst, not an utterance: keep listening.
        this.state = "waiting";
        this.aboveSince = null;
        return "speech_cancel";
      }
      this.state = "ended";
      return "speech_end";
    }
    return null;
  }
}
