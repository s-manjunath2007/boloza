"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { classifyCapture, frameRms, micErrorFromException, type MicError } from "@/lib/audio";

export type RecorderState = "idle" | "requesting" | "recording" | "stopped";
export type RecorderError = MicError | "silent" | "too_short" | "empty" | null;

export const MAX_SECONDS = 30;
const HISTORY = 96;
const SAMPLE_MS = 50;

function pickMime(): string | undefined {
  // Chrome / Android Chrome: WebM-Opus · Firefox: Ogg-Opus · Safari / iOS: MP4-AAC.
  const types = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4", "audio/webm"];
  return types.find((t) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t));
}

type AudioContextCtor = typeof AudioContext;
const audioContextCtor = (): AudioContextCtor | undefined =>
  typeof window === "undefined"
    ? undefined
    : window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;

/**
 * Real microphone capture with MediaRecorder. A Web Audio AnalyserNode drives the live level meter
 * and supplies the evidence for the silence check; the recording itself does not depend on it.
 *
 * The AudioContext is created synchronously inside the tap (before the permission prompt) and
 * explicitly resumed, because browsers start a context created outside a user gesture in the
 * "suspended" state, and a suspended analyser reads all zeros.
 */
export function useRecorder(onComplete: (blob: Blob) => void) {
  const [state, setState] = useState<RecorderState>("idle");
  const [error, setError] = useState<RecorderError>(null);
  const [elapsed, setElapsed] = useState(0);
  const levels = useRef<number[]>(new Array(HISTORY).fill(0));
  const stream = useRef<MediaStream | null>(null);
  const ctx = useRef<AudioContext | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const timers = useRef<{ sample?: number; limit?: number }>({});
  const onCompleteRef = useRef(onComplete);
  useEffect(() => {
    onCompleteRef.current = onComplete;
  });

  const cleanup = useCallback(() => {
    window.clearInterval(timers.current.sample);
    window.clearTimeout(timers.current.limit);
    timers.current = {};
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    ctx.current?.close().catch(() => undefined);
    ctx.current = null;
  }, []);

  useEffect(
    () => () => {
      if (recorder.current && recorder.current.state !== "inactive") {
        recorder.current.onstop = null;
        recorder.current.stop();
      }
      cleanup();
    },
    [cleanup],
  );

  const stop = useCallback(() => {
    if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
  }, []);

  const start = useCallback(async () => {
    setError(null);
    if (typeof window === "undefined" || typeof MediaRecorder === "undefined") {
      setError("unsupported");
      return;
    }
    // getUserMedia only exists on secure origins (https or localhost).
    if (!navigator.mediaDevices?.getUserMedia) {
      setError(window.isSecureContext === false ? "insecure" : "unsupported");
      return;
    }

    // Create and resume the level-meter context while we still hold the tap's user activation.
    const AC = audioContextCtor();
    let audioCtx: AudioContext | null = null;
    try {
      audioCtx = AC ? new AC() : null;
      void audioCtx?.resume().catch(() => undefined);
    } catch {
      audioCtx = null; // The recording works without the meter.
    }

    setState("requesting");
    let media: MediaStream;
    try {
      media = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: { ideal: 1 } },
      });
    } catch (err) {
      audioCtx?.close().catch(() => undefined);
      setError(micErrorFromException(err));
      setState("idle");
      return;
    }
    const track = media.getAudioTracks()[0];
    if (!track || track.readyState === "ended") {
      media.getTracks().forEach((t) => t.stop());
      audioCtx?.close().catch(() => undefined);
      setError("nodevice");
      setState("idle");
      return;
    }
    stream.current = media;
    ctx.current = audioCtx;

    // Level meter. Any failure here only disables the meter (and with it the local silence check).
    let analyser: AnalyserNode | null = null;
    let buf: Float32Array<ArrayBuffer> | null = null;
    if (audioCtx) {
      try {
        if (audioCtx.state === "suspended") await audioCtx.resume();
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 1024;
        audioCtx.createMediaStreamSource(media).connect(analyser);
        buf = new Float32Array(analyser.fftSize);
      } catch {
        analyser = null;
      }
    }

    let rec: MediaRecorder;
    const mimeType = pickMime();
    try {
      rec = new MediaRecorder(media, mimeType ? { mimeType, audioBitsPerSecond: 32000 } : undefined);
    } catch {
      rec = new MediaRecorder(media); // Some Android builds reject the bitrate option.
    }
    recorder.current = rec;
    const chunks: Blob[] = [];
    let peak: number | null = null;
    let meterRan = false;
    const startedAt = performance.now();

    rec.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    rec.onstop = () => {
      const durationMs = performance.now() - startedAt;
      cleanup();
      setState("stopped");
      const blob = new Blob(chunks, { type: rec.mimeType || mimeType || "audio/webm" });
      const verdict = classifyCapture({ durationMs, bytes: blob.size, peakRms: peak, meterRunning: meterRan });
      if (verdict !== "ok") {
        setError(verdict);
        return;
      }
      onCompleteRef.current(blob);
    };
    rec.onerror = () => stop();
    // If the microphone disappears mid-recording (unplugged, taken by a call), finish what we have.
    track.addEventListener("ended", () => stop());

    levels.current = new Array(HISTORY).fill(0);
    setElapsed(0);
    rec.start(250);
    setState("recording");

    // Timers, not requestAnimationFrame: rAF pauses in background tabs and with the screen locked,
    // which previously also stopped the 30-second limit.
    timers.current.limit = window.setTimeout(stop, MAX_SECONDS * 1000);
    timers.current.sample = window.setInterval(() => {
      setElapsed(Math.min(MAX_SECONDS, Math.floor((performance.now() - startedAt) / 1000)));
      if (!analyser || !buf || audioCtx?.state !== "running") return;
      meterRan = true;
      analyser.getFloatTimeDomainData(buf);
      const rms = frameRms(buf);
      peak = Math.max(peak ?? 0, rms);
      levels.current.push(rms);
      levels.current.shift();
    }, SAMPLE_MS);
  }, [cleanup, stop]);

  const reset = useCallback(() => {
    setError(null);
    setState("idle");
    setElapsed(0);
    levels.current = new Array(HISTORY).fill(0);
  }, []);

  return { state, error, elapsed, levels, start, stop, reset };
}
