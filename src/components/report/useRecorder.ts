"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type RecorderState = "idle" | "requesting" | "recording" | "stopped";
export type RecorderError = "denied" | "nodevice" | "unsupported" | "silent" | null;

export const MAX_SECONDS = 30;
const HISTORY = 96;

function pickMime(): string | undefined {
  const types = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4", "audio/webm"];
  return types.find((t) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t));
}

/**
 * Real microphone capture. The level history is computed from the live AnalyserNode (RMS of the
 * time-domain signal), so the waveform only moves when the microphone actually hears something.
 * Nothing is recorded before the browser's permission prompt is accepted.
 */
export function useRecorder(onComplete: (blob: Blob) => void) {
  const [state, setState] = useState<RecorderState>("idle");
  const [error, setError] = useState<RecorderError>(null);
  const [elapsed, setElapsed] = useState(0);
  const levels = useRef<number[]>(new Array(HISTORY).fill(0));
  const peak = useRef(0);
  const stream = useRef<MediaStream | null>(null);
  const ctx = useRef<AudioContext | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const raf = useRef<number | null>(null);
  const startedAt = useRef(0);
  const onCompleteRef = useRef(onComplete);
  useEffect(() => {
    onCompleteRef.current = onComplete;
  });

  const cleanup = useCallback(() => {
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    ctx.current?.close().catch(() => undefined);
    ctx.current = null;
  }, []);

  useEffect(() => cleanup, [cleanup]);

  const stop = useCallback(() => {
    if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
  }, []);

  const start = useCallback(async () => {
    setError(null);
    if (typeof window === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("unsupported");
      return;
    }
    setState("requesting");
    let media: MediaStream;
    try {
      media = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    } catch (err) {
      const name = (err as DOMException)?.name;
      setError(name === "NotFoundError" || name === "OverconstrainedError" ? "nodevice" : name === "NotAllowedError" || name === "SecurityError" ? "denied" : "unsupported");
      setState("idle");
      return;
    }
    stream.current = media;

    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const audioCtx = new AC();
    ctx.current = audioCtx;
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 1024;
    audioCtx.createMediaStreamSource(media).connect(analyser);
    const buf = new Float32Array(analyser.fftSize);

    const mimeType = pickMime();
    const rec = new MediaRecorder(media, mimeType ? { mimeType, audioBitsPerSecond: 32000 } : undefined);
    recorder.current = rec;
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
    rec.onstop = () => {
      const heard = peak.current;
      cleanup();
      setState("stopped");
      if (heard < 0.012) {
        setError("silent");
        return;
      }
      onCompleteRef.current(new Blob(chunks, { type: rec.mimeType || mimeType || "audio/webm" }));
    };

    levels.current = new Array(HISTORY).fill(0);
    peak.current = 0;
    startedAt.current = performance.now();
    setElapsed(0);
    rec.start(250);
    setState("recording");

    let lastSample = 0;
    const tick = (now: number) => {
      const secs = (now - startedAt.current) / 1000;
      if (secs >= MAX_SECONDS) {
        stop();
        return;
      }
      if (now - lastSample > 45) {
        lastSample = now;
        analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        const rms = Math.sqrt(sum / buf.length);
        peak.current = Math.max(peak.current, rms);
        levels.current.push(rms);
        levels.current.shift();
        setElapsed(Math.floor(secs));
      }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }, [cleanup, stop]);

  const reset = useCallback(() => {
    setError(null);
    setState("idle");
    setElapsed(0);
    levels.current = new Array(HISTORY).fill(0);
  }, []);

  return { state, error, elapsed, levels, start, stop, reset };
}
