"use client";

import { useEffect, useRef, useState } from "react";
import { useApp } from "@/components/AppProvider";
import { CATEGORIES } from "@/lib/taxonomy/categories";
import type { Complaint } from "@/lib/schema/complaint";
import { VoiceInput } from "./VoiceInput";
import { LANGUAGE_META } from "@/lib/languages";

export interface AnswerLogEntry { question: string; answer: string | null }

/** One short question at a time, answered by voice or text. Never a long form. */
export function Clarification({
  draft,
  log,
  busy,
  onAnswer,
}: {
  draft: Complaint;
  log: AnswerLogEntry[];
  busy: boolean;
  onAnswer: (answer: string | null, skip: boolean) => void;
}) {
  const { t, lang } = useApp();
  const q = draft.clarification_question!;
  const [answer, setAnswer] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const qLang = draft.original_language !== "auto" ? draft.original_language : draft.detected_language ?? "en";

  const qKey = `${q.field}:${q.question}`;
  const [answeredKey, setAnsweredKey] = useState(qKey);
  if (answeredKey !== qKey) {
    setAnsweredKey(qKey);
    setAnswer("");
  }
  useEffect(() => {
    if (q.field !== "category") input.current?.focus();
  }, [qKey, q.field]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (answer.trim()) onAnswer(answer.trim(), false);
  };

  return (
    <div className="panel process-card reveal" aria-live="polite">
      {log.length > 0 && (
        <dl className="answer-log" style={{ marginBottom: 20 }}>
          {log.map((l, i) => (
            <div key={i}>
              <dt lang={LANGUAGE_META[qLang].htmlLang}>{l.question}</dt>
              <dd>{l.answer ?? <span className="subtle">{t("clarify.skip")}</span>}</dd>
            </div>
          ))}
        </dl>
      )}
      <p className="eyebrow">{t("clarify.title")} · {q.required ? t("clarify.required") : t("clarify.optionalHint")}</p>
      <h2 className="clarify-q" lang={LANGUAGE_META[qLang].htmlLang} id="clarify-q">{q.question}</h2>

      {q.field === "category" ? (
        <>
          <p className="meta">{t("clarify.pickCategory")}</p>
          <div className="cat-grid" role="group" aria-labelledby="clarify-q">
            {CATEGORIES.map((c) => (
              <button key={c.id} type="button" className="cat-option" disabled={busy} onClick={() => onAnswer(c.id, false)}>
                {c.label[lang]}
              </button>
            ))}
          </div>
        </>
      ) : (
        <form onSubmit={submit} className="stack" style={{ marginTop: 16 }}>
          <div>
            <label className="sr-only" htmlFor="clarify-answer">{t("clarify.answer")}</label>
            <input
              ref={input}
              id="clarify-answer"
              className="input"
              value={answer}
              maxLength={300}
              onChange={(e) => setAnswer(e.target.value)}
              placeholder={t("clarify.answer")}
              disabled={busy}
              autoComplete="off"
            />
          </div>
          <VoiceInput compact typeTarget="clarify-answer" onTranscript={(text) => setAnswer(text)} />
          <div className="row">
            <button type="submit" className="btn btn-primary" disabled={busy || !answer.trim()}>{t("clarify.continue")}</button>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => onAnswer(null, true)}>
              {q.required ? t("clarify.dontKnow") : t("clarify.skip")}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
