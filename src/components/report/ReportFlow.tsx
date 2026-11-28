"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "@/components/AppProvider";
import { ComplaintReview } from "@/components/complaint/ComplaintReview";
import { EXAMPLES } from "@/lib/examples";
import { getCategory } from "@/lib/taxonomy/categories";
import { LANGUAGE_META, type Lang } from "@/lib/languages";
import type { Complaint, ComplaintLocation } from "@/lib/schema/complaint";
import type { PipelineErrorCode, PipelineEvent, Stage } from "@/lib/pipeline/stages";
import type { MessageKey } from "@/lib/i18n/messages";
import { VoiceInput } from "./VoiceInput";
import { PhotoAttach, type PhotoItem } from "./PhotoAttach";
import { LocationAttach, emptyLocation, type LocationValue } from "./LocationAttach";
import { ProcessingStages, initialStages, type StageMap } from "./ProcessingStages";
import { Clarification, type AnswerLogEntry } from "./Clarification";
import { streamEvents, type StreamFailure } from "./stream";

type Phase = "compose" | "processing" | "clarify" | "review";
interface FlowError { code: PipelineErrorCode | "network" | "rate_limited" | "too_short"; stage: Stage | null; retryable: boolean; canUseRules: boolean }

const MIN_CHARS = 8;

export function ReportFlow() {
  const { t, choice, status, lang } = useApp();
  const router = useRouter();

  // Composer state is kept for the whole flow, so "Edit description" never loses input.
  const [text, setText] = useState("");
  const [inputMode, setInputMode] = useState<"voice" | "text">("text");
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [loc, setLoc] = useState<LocationValue>(emptyLocation);
  const [touched, setTouched] = useState(false);

  const [phase, setPhase] = useState<Phase>("compose");
  const [stages, setStages] = useState<StageMap>(initialStages);
  const [stageSubset, setStageSubset] = useState<Stage[] | undefined>(undefined);
  const [engine, setEngine] = useState<{ engine: "ai" | "rules"; provider: string } | null>(null);
  const [draft, setDraft] = useState<Complaint | null>(null);
  const [answers, setAnswers] = useState<AnswerLogEntry[]>([]);
  const [error, setError] = useState<FlowError | null>(null);
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => { if (phase !== "compose") heading.current?.focus(); }, [phase]);

  const uploading = photos.some((p) => p.status === "uploading");
  const tooShort = text.trim().length < MIN_CHARS;

  const consume = useCallback(async (gen: AsyncGenerator<PipelineEvent>) => {
    try {
      for await (const ev of gen) {
        if (ev.type === "stage") setStages((s) => ({ ...s, [ev.stage]: ev.status }));
        else if (ev.type === "meta") setEngine({ engine: ev.engine, provider: ev.provider });
        else if (ev.type === "clarify") { setDraft(ev.draft); setPhase("clarify"); }
        else if (ev.type === "result") { setDraft(ev.draft); setPhase("review"); }
        else if (ev.type === "error") {
          if (ev.stage) setStages((s) => ({ ...s, [ev.stage!]: "error" }));
          setError({ code: ev.code, stage: ev.stage, retryable: ev.retryable, canUseRules: ev.canUseRules });
        }
      }
    } catch (e) {
      const f = e as StreamFailure;
      setError({
        code: f.kind === "http" ? (f.code === "rate_limited" ? "rate_limited" : f.code === "too_short" ? "too_short" : "internal") : "network",
        stage: null,
        retryable: true,
        canUseRules: false,
      });
    }
  }, []);

  const process = async (engineOverride?: "rules") => {
    setTouched(true);
    if (tooShort || uploading) return;
    abort.current?.abort();
    abort.current = new AbortController();
    setError(null);
    setDraft(null);
    setAnswers([]);
    setEngine(null);
    setStages(initialStages());
    setStageSubset(undefined);
    setPhase("processing");
    const typed = loc.text.trim();
    const location: ComplaintLocation | null =
      typed || loc.coords
        ? {
            text: typed || null,
            area: typed && loc.textSource === "map" ? loc.area : null,
            city: typed && loc.textSource === "map" ? loc.city : null,
            source: typed ? loc.textSource ?? "edited" : loc.coordsSource ?? "gps",
            coordinates: loc.coords,
          }
        : null;
    const landmark = loc.landmark ? { value: loc.landmark, source: "map" as const } : null;
    await consume(
      streamEvents(
        "/api/process",
        {
          text: text.trim(),
          language: choice,
          input_mode: inputMode,
          location,
          landmark,
          evidence_references: photos.filter((p) => p.status === "done" && p.id).map((p) => p.id),
          engine: engineOverride,
        },
        abort.current.signal,
      ),
    );
  };

  const answer = async (value: string | null, skip: boolean) => {
    if (!draft?.clarification_question) return;
    const q = draft.clarification_question;
    setBusy(true);
    setError(null);
    setAnswers((a) => [...a, { question: q.question, answer: skip ? null : q.field === "category" ? getCategory(value)?.label[lang] ?? value : value }]);
    const subset: Stage[] = q.field === "category" ? ["extract", "check", "prepare", "ready"] : ["check", "prepare", "ready"];
    setStageSubset(subset);
    setStages((s) => ({ ...s, ...Object.fromEntries(subset.map((x) => [x, "pending"])) }));
    setPhase("processing");
    abort.current = new AbortController();
    await consume(streamEvents("/api/clarify", { draft, field: q.field, answer: value, skip }, abort.current.signal));
    setBusy(false);
  };

  const save = async (c: Complaint) => {
    try {
      const res = await fetch("/api/complaints", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ complaint: c }) });
      if (!res.ok) return false;
      const json = await res.json();
      router.push(`/complaints/${json.record.complaint.complaint_id}?new=1`);
      return true;
    } catch {
      return false;
    }
  };

  const reset = () => {
    abort.current?.abort();
    photos.forEach((p) => URL.revokeObjectURL(p.preview));
    setText(""); setPhotos([]); setLoc(emptyLocation()); setTouched(false);
    setDraft(null); setAnswers([]); setError(null); setEngine(null); setStages(initialStages());
    setInputMode("text");
    setPhase("compose");
  };

  const onTranscript = useCallback((transcript: string) => {
    setText((prev) => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript));
    setInputMode("voice");
  }, []);

  /* --------------------------------- views -------------------------------- */

  if (phase === "review" && draft) {
    return (
      <div className="container page">
        <h1 ref={heading} tabIndex={-1} className="sr-only">{t("review.title")}</h1>
        <ComplaintReview initial={draft} mode="draft" status="ready_for_review" onSave={save} onNew={reset} reveal />
      </div>
    );
  }

  if (phase === "processing" || phase === "clarify") {
    const errMsg = error ? t(`err.${error.code === "too_short" ? "internal" : error.code}` as MessageKey) : null;
    return (
      <div className="container page">
        <div style={{ maxWidth: 680, margin: "0 auto" }} className="stack">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h1 ref={heading} tabIndex={-1} style={{ fontSize: "var(--fs-h2)" }}>{t("stage.heading")}</h1>
            {engine && <span className="tag tag-outline">{engine.engine === "ai" ? t("engine.ai", { p: engine.provider }) : t("engine.rules")}</span>}
          </div>
          {phase === "clarify" && draft?.clarification_question && !error ? (
            <Clarification draft={draft} log={answers} busy={busy} onAnswer={answer} />
          ) : (
            <div className="panel process-card">
              <p className="process-quote" lang={choice === "auto" ? undefined : LANGUAGE_META[choice as Lang].htmlLang}>{text}</p>
              <ProcessingStages stages={stages} only={stageSubset} />
              {error && (
                <div className="stack" style={{ marginTop: 20 }}>
                  <p className="notice notice-error" role="alert">{errMsg}</p>
                  <div className="row">
                    {error.retryable && <button type="button" className="btn btn-primary" onClick={() => { if (draft?.clarification_question && stageSubset) { setError(null); setPhase("clarify"); } else void process(); }}>{t("err.retry")}</button>}
                    {error.canUseRules && <button type="button" className="btn btn-secondary" onClick={() => process("rules")}>{t("err.useRules")}</button>}
                    <button type="button" className="btn btn-ghost" onClick={() => { setError(null); setPhase("compose"); }}>{t("err.edit")}</button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="container page">
      <div className="page-head">
        <h1>{t("report.title")}</h1>
        <p>{t("report.subtitle")}</p>
      </div>
      <div className="report-grid">
        <form
          className="panel composer"
          onSubmit={(e) => { e.preventDefault(); void process(); }}
          noValidate
        >
          <VoiceInput onTranscript={onTranscript} />
          <div className="composer-body">
            <label className="label" htmlFor="desc">{t("text.label")}</label>
            <textarea
              id="desc"
              className="textarea"
              value={text}
              maxLength={5000}
              rows={5}
              placeholder={t("text.placeholder")}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void process(); } }}
              aria-invalid={touched && tooShort}
              aria-describedby="desc-help"
            />
            <div className="row" style={{ justifyContent: "space-between", marginTop: 6 }}>
              <p id="desc-help" className={touched && tooShort ? "field-error" : "help"} style={{ marginTop: 0 }} role={touched && tooShort ? "alert" : undefined}>
                {touched && tooShort ? t("text.tooShort") : t("text.help")}
              </p>
              <span className="meta" aria-hidden>{t("text.count", { n: text.length })}</span>
            </div>
            <div className="attach-row">
              <PhotoAttach items={photos} setItems={setPhotos} />
              <LocationAttach value={loc} onChange={setLoc} />
            </div>
          </div>
          <div className="composer-foot">
            {status.demo && <span className="demo-badge" title={t("demo.explain")}>{t("engine.rules")}</span>}
            <button type="submit" className="btn btn-primary" disabled={uploading}>
              {t("submit")}
            </button>
          </div>
        </form>

        <aside className="report-aside" aria-label={t("steps.title")}>
          <section className="aside-section">
            <h2>{t("steps.title")}</h2>
            <ol className="steps">
              {(["steps.1", "steps.2", "steps.3", "steps.4"] as const).map((k) => <li key={k}>{t(k)}</li>)}
            </ol>
          </section>
          <section className="aside-section">
            <h2>{t("examples.title")}</h2>
            {EXAMPLES.map((ex) => (
              <button
                key={ex.lang}
                type="button"
                className="example"
                lang={LANGUAGE_META[ex.lang].htmlLang}
                onClick={() => { setText(ex.text); setInputMode("text"); document.getElementById("desc")?.focus(); }}
                aria-label={`${t("examples.use")}: ${ex.text}`}
              >
                <span className="meta">{LANGUAGE_META[ex.lang].native}</span>
                {ex.text}
              </button>
            ))}
          </section>
          <section className="aside-section">
            <h2>{t("privacy.title")}</h2>
            <p className="small muted">{t("privacy.body")}</p>
            <p className="small" style={{ marginTop: 8 }}><Link href="/how-it-works#privacy">{t("privacy.more")}</Link></p>
          </section>
          {status.demo && (
            <section className="aside-section">
              <p className="notice notice-warning">{t("demo.explain")}</p>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
