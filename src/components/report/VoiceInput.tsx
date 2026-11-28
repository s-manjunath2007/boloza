"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "@/components/AppProvider";
import { MAX_SECONDS, useRecorder } from "./useRecorder";
import { LANGUAGE_META, LANGUAGES, type Lang, type LangChoice } from "@/lib/languages";
import { transcribeFailure, type TranscribeFailure } from "@/lib/audio";
import type { MessageKey } from "@/lib/i18n/messages";

type Phase = "idle" | "transcribing" | "done" | "failed";

const FAILURE_MESSAGE: Record<TranscribeFailure, MessageKey> = {
  no_speech: "voice.noSpeech",
  rate_limited: "voice.rateLimited",
  network: "voice.network",
  too_large: "voice.tooLong",
  failed: "voice.failed",
};

const MIC_MESSAGE: Record<string, MessageKey> = {
  denied: "voice.denied",
  insecure: "voice.insecure",
  nodevice: "voice.nodevice",
  busy: "voice.busy",
  unsupported: "voice.unsupported",
  silent: "voice.silent",
  too_short: "voice.tooShort",
  empty: "voice.empty",
};

export function Waveform({ levels, active }: { levels: React.MutableRefObject<number[]>; active: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const c = el.getContext("2d");
    if (!c) return;
    let raf = 0;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (el.width !== w * dpr) { el.width = w * dpr; el.height = h * dpr; }
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, w, h);
      const color = getComputedStyle(el).color;
      c.fillStyle = color;
      const data = levels.current;
      const bars = Math.max(16, Math.floor(w / 5));
      const slice = data.slice(-bars);
      const gap = w / bars;
      for (let i = 0; i < slice.length; i++) {
        // Map RMS (≈0–0.3 for speech) to bar height; silence stays a flat 2px line.
        const v = Math.min(1, slice[i] * 6);
        const bh = Math.max(2, v * h);
        c.globalAlpha = active ? 0.35 + 0.65 * (i / slice.length) : 0.35;
        c.fillRect(i * gap, (h - bh) / 2, Math.max(2, gap - 2), bh);
      }
      if (active) raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [levels, active]);
  return <canvas ref={canvas} className="wave" aria-hidden style={{ color: "var(--text)" }} />;
}

const MicIcon = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </svg>
);
const StopIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden><rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" /></svg>
);

/**
 * Voice capture + server transcription. `compact` is used for answering clarification questions.
 * The transcript is handed back for the citizen to check and edit — never processed silently.
 */
export function VoiceInput({
  onTranscript,
  compact = false,
  typeTarget = "desc",
}: {
  onTranscript: (text: string, lang: Lang | null) => void;
  compact?: boolean;
  /** id of the text field the "Type instead" button focuses — typing always works without voice. */
  typeTarget?: string;
}) {
  const { t, status } = useApp();
  const [phase, setPhase] = useState<Phase>("idle");
  const [lastBlob, setLastBlob] = useState<Blob | null>(null);
  const [failure, setFailure] = useState<TranscribeFailure>("failed");
  const [detected, setDetected] = useState<{ lang: Lang; confidence: number | null } | null>(null);
  // Spoken language: detected automatically by default. Choosing one is an optional override for
  // when detection gets it wrong; it is independent of the interface language.
  const [spoken, setSpoken] = useState<LangChoice>("auto");

  const transcribe = useCallback(
    async (blob: Blob) => {
      setLastBlob(blob);
      setPhase("transcribing");
      setDetected(null);
      const fd = new FormData();
      fd.append("audio", blob, "recording");
      // "auto" lets the speech service identify Kannada, Telugu, Hindi, English or a code-mix.
      fd.append("language", spoken);
      let res: Response;
      try {
        res = await fetch("/api/transcribe", { method: "POST", body: fd });
      } catch {
        setFailure("network");
        setPhase("failed");
        return;
      }
      const json = await res.json().catch(() => null);
      const transcript = typeof json?.transcript === "string" ? json.transcript.trim() : "";
      if (!res.ok || !transcript) {
        setFailure(transcribeFailure(res.status, res.ok ? "empty_transcript" : json?.error?.code));
        setPhase("failed");
        return;
      }
      const lang: Lang | null = json.language in LANGUAGE_META ? json.language : null;
      setDetected(lang ? { lang, confidence: typeof json.confidence === "number" ? json.confidence : null } : null);
      onTranscript(transcript, lang);
      setPhase("done");
    },
    [onTranscript, spoken],
  );

  const rec = useRecorder(transcribe);
  const recording = rec.state === "recording";
  const unavailable = !status.speech;

  const handleClick = () => {
    if (recording) rec.stop();
    else {
      setPhase("idle");
      rec.start();
    }
  };

  // The ring around the mic follows the live input level (written directly to avoid re-rendering).
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!recording) return;
    let raf = 0;
    const loop = () => {
      const l = rec.levels.current[rec.levels.current.length - 1] ?? 0;
      btn.current?.style.setProperty("--level-scale", String(1 + Math.min(0.25, l * 2.5)));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [recording, rec.levels]);

  // In the compact clarification variant, an unavailable voice service is simply not offered.
  if (compact && unavailable) return null;

  let message: { text: string; tone?: "error" | "success" } | null = null;
  if (unavailable) message = { text: t("voice.unavailable") };
  else if (rec.error) message = { text: t(MIC_MESSAGE[rec.error] ?? "voice.unsupported"), tone: "error" };
  else if (phase === "failed") message = { text: t(FAILURE_MESSAGE[failure]), tone: "error" };
  else if (phase === "done") {
    const sure = detected && (detected.confidence === null || detected.confidence >= 0.6);
    const lead = detected
      ? t(sure ? "voice.detected" : "voice.detectedUnsure", { lang: `${LANGUAGE_META[detected.lang].native}${detected.lang === "en" ? "" : ` (${LANGUAGE_META[detected.lang].english})`}` })
      : null;
    message = { text: lead ? `${lead} ${t("voice.done")}` : t("voice.done"), tone: "success" };
  }
  const showTypeInstead = unavailable || message?.tone === "error";
  const typeInstead = () => {
    const el = document.getElementById(typeTarget);
    if (el instanceof HTMLElement) {
      el.focus();
      el.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  };

  // Every state below reflects a real event: the permission prompt, the detector hearing (or not
  // yet hearing) speech, the upload, the speech service's answer.
  const statusText = recording
    ? rec.speech === "speaking"
      ? t("voice.hearing")
      : rec.speech === "waiting"
        ? t("voice.listeningStart")
        : t("voice.listeningManual")
    : rec.state === "requesting"
      ? t("voice.requesting")
      : phase === "transcribing"
        ? t("voice.transcribingAuto")
        : compact
          ? t("clarify.answer")
          : t("voice.hint");

  return (
    <div className={compact ? "row" : "voice-zone"} style={compact ? { alignItems: "center", gap: 14 } : undefined}>
      <button
        ref={btn}
        type="button"
        className="mic-btn"
        data-state={recording ? "recording" : "idle"}
        data-speech={recording ? rec.speech : undefined}
        style={compact ? { width: 48, height: 48 } : undefined}
        onClick={handleClick}
        disabled={unavailable || rec.state === "requesting" || phase === "transcribing"}
        aria-label={recording ? t("voice.stop") : t("voice.start")}
        aria-pressed={recording}
      >
        {recording ? <StopIcon /> : <MicIcon />}
      </button>
      <div className="voice-body" style={compact ? { flex: 1, minWidth: 160 } : undefined}>
        <div className="voice-status" aria-live="polite">
          {recording && <span className="live-dot" aria-hidden />}
          <span>{statusText}</span>
          {recording && (
            <span className="timer">
              0:{String(rec.elapsed).padStart(2, "0")} / 0:{MAX_SECONDS}
            </span>
          )}
        </div>
        {recording && rec.speech !== "off" && !compact && <p className="help" style={{ margin: 0 }}>{t("voice.autoStopHint")}</p>}
        {!compact && <Waveform levels={rec.levels} active={recording} />}
        {!compact && (
          <div className="row voice-lang no-print" style={{ gap: 8, alignItems: "center" }}>
            <label className="meta" htmlFor="spoken-lang">{t("voice.spokenLang")}</label>
            <select id="spoken-lang" className="select select-compact" value={spoken} disabled={recording || phase === "transcribing"} onChange={(e) => setSpoken(e.target.value as LangChoice)}>
              <option value="auto">{t("voice.autoDetect")}</option>
              {LANGUAGES.map((l) => <option key={l} value={l}>{LANGUAGE_META[l].native}</option>)}
            </select>
          </div>
        )}
        {message && (
          <p className="voice-msg" data-tone={message.tone} role={message.tone === "error" ? "alert" : undefined}>
            {message.text}
            {phase === "failed" && lastBlob && failure !== "no_speech" && failure !== "too_large" && !rec.error && (
              <>
                {" "}
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => transcribe(lastBlob)}>{t("err.retry")}</button>
              </>
            )}
            {showTypeInstead && (
              <>
                {" "}
                <button type="button" className="btn btn-ghost btn-sm" onClick={typeInstead}>{t("voice.typeInstead")}</button>
              </>
            )}
          </p>
        )}
      </div>
    </div>
  );
}
