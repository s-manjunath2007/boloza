"use client";

/* eslint-disable @next/next/no-img-element */
import { useMemo, useState, useSyncExternalStore } from "react";
import { useApp } from "@/components/AppProvider";
import { CATEGORIES, getCategory, type FactField } from "@/lib/taxonomy/categories";
import type { Complaint, ComplaintStatus, Fact, FactSource } from "@/lib/schema/complaint";
import type { MessageKey } from "@/lib/i18n/messages";
import { formatComplaint } from "./format";

const FACT_FIELDS: Exclude<FactField, "location">[] = ["landmark", "duration", "observed_date", "frequency", "reported_impact"];

export function SourceTag({ source }: { source: FactSource | null }) {
  const { t } = useApp();
  if (!source) return null;
  return <span className="tag">{t(`source.${source}`)}</span>;
}

export function StatusTag({ status }: { status: ComplaintStatus }) {
  const { t } = useApp();
  const tone = status === "saved" || status === "exported" ? "tag-success" : status === "submission_failed" ? "tag-error" : status === "needs_clarification" ? "tag-warning" : "";
  return <span className={`tag ${tone}`}>{t(`status.${status}`)}</span>;
}

export function UrgencyView({ c }: { c: Complaint }) {
  const { t } = useApp();
  return (
    <div>
      <div className="urgency">
        <span className="urgency-bar" data-level={c.urgency.level} aria-hidden><span /><span /><span /><span /></span>
        <strong style={{ fontWeight: 600 }}>{t(`urgency.${c.urgency.level}`)}</strong>
      </div>
      {c.urgency.reasons.length > 0 && (
        <ul className="reasons">
          {c.urgency.reasons.map((r) => <li key={r} className="tag tag-outline">{t(`reason.${r}`)}</li>)}
        </ul>
      )}
      <p className="meta" style={{ marginTop: 8 }}>{t("urgency.basis")}</p>
    </div>
  );
}

function DepartmentView({ c }: { c: Complaint }) {
  const { t } = useApp();
  const d = c.suggested_department;
  if (!d) return <p className="small muted">{t("dept.unavailable")}</p>;
  return (
    <div className="dept-card">
      <h3>{d.name}</h3>
      <p className="meta" style={{ marginTop: 4 }}>{t("dept.verified", { d: d.verified_on })}</p>
      {d.note && <p className="meta" style={{ marginTop: 6 }}>{d.note}</p>}
      <div className="dept-links">
        <a href={d.homepage} target="_blank" rel="noopener noreferrer">{t("dept.homepage")} ↗</a>
        {d.grievance_url && <a href={d.grievance_url} target="_blank" rel="noopener noreferrer">{t("dept.grievance")} ↗</a>}
        {d.helpline && <span>{t("dept.helpline")}: <a href={`tel:${d.helpline}`}>{d.helpline}</a></span>}
      </div>
    </div>
  );
}

export interface ReviewProps {
  initial: Complaint;
  mode: "draft" | "saved";
  status: ComplaintStatus;
  busy?: boolean;
  /** Draft: save new. Saved: persist edits. Returns false on failure. */
  onSave: (c: Complaint) => Promise<boolean>;
  onExported?: (format: "text" | "print" | "copy" | "share") => void;
  onNew?: () => void;
  onDelete?: () => void;
  aside?: React.ReactNode;
  reveal?: boolean;
}

/** Editable structured complaint, with provenance shown for every fact. */
export function ComplaintReview({ initial, mode, status, busy, onSave, onExported, onNew, onDelete, aside, reveal }: ReviewProps) {
  const { t, lang } = useApp();
  const [c, setC] = useState<Complaint>(initial);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const canShare = useSyncExternalStore(
    () => () => {},
    () => typeof navigator.share === "function",
    () => false,
  );
  // A freshly loaded/saved record replaces local edits (React's "adjust state on prop change").
  const [shown, setShown] = useState(initial);
  if (shown !== initial) {
    setShown(initial);
    setC(initial);
    setDirty(false);
  }

  const category = getCategory(c.category);
  const out = useMemo(() => (c.original_language !== "auto" ? c.original_language : c.detected_language ?? lang), [c, lang]);
  const update = (patch: Partial<Complaint>) => { setC((prev) => ({ ...prev, ...patch })); setDirty(true); setNotice(null); };
  const setFact = (f: (typeof FACT_FIELDS)[number], value: string) => {
    const v = value.trim() ? value : null;
    const next: Fact = { value: v, source: v === null ? null : v === initial[f].value ? initial[f].source : "edited" };
    update({ [f]: next } as Partial<Complaint>);
  };
  const setLocationText = (value: string) => {
    const v = value.trim() ? value : null;
    update({ location: { ...c.location, text: v, area: null, city: null, source: v === null ? (c.location.coordinates ? "gps" : null) : v === initial.location.text ? initial.location.source : "edited" } });
  };

  const save = async () => {
    setSaving(true);
    const clean: Complaint = {
      ...c,
      title: c.title.trim() || initial.title,
      description: c.description.trim() || initial.description,
    };
    const ok = await onSave(clean);
    setSaving(false);
    if (ok) {
      setDirty(false);
      if (mode === "saved") setNotice({ tone: "success", text: t("action.savedChanges") });
    } else setNotice({ tone: "error", text: t("err.saveFailed") });
  };

  const text = () => formatComplaint(c, t, out);
  const download = () => {
    const url = URL.createObjectURL(new Blob([text()], { type: "text/plain;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `boloza-complaint-${c.complaint_id.slice(0, 8)}.txt` });
    a.click();
    URL.revokeObjectURL(url);
    onExported?.("text");
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      onExported?.("copy");
    } catch {
      setNotice({ tone: "error", text: t("err.internal") });
    }
  };
  const share = async () => {
    try {
      await navigator.share({ title: c.title, text: text() });
      onExported?.("share");
    } catch {
      /* cancelled by user */
    }
  };
  const print = () => { window.print(); onExported?.("print"); };

  const generatedTag = c.processing_engine === "ai" ? <span className="tag">{t("review.generated")}</span> : <span className="tag">{t("review.yourWords")}</span>;
  const revealCls = (n: number) => (reveal ? `reveal reveal-${n}` : undefined);
  const missing = c.missing_fields.filter((f) => f === "category" ? !c.category : f === "location" ? !(c.location.text || c.location.coordinates) : !c[f].value);

  return (
    <div className="review-grid">
      <div className="panel panel-pad">
        <div className={`review-head ${revealCls(1) ?? ""}`}>
          <div className="titles">
            <p className="eyebrow">{category ? category.label[lang] : t("field.category")}</p>
            <h2 style={{ marginTop: 4 }}>{mode === "draft" ? t("review.title") : c.title}</h2>
            {mode === "draft" && <p className="muted small" style={{ marginTop: 6 }}>{t("review.subtitle")}</p>}
          </div>
          <div className="row">
            <StatusTag status={status} />
            <span className="tag tag-outline">{c.processing_engine === "ai" ? "AI" : t("engine.rules")}</span>
          </div>
        </div>

        <div className={`fields ${revealCls(2) ?? ""}`}>
          <div>
            <div className="field-head"><label className="label" htmlFor="f-title">{t("field.title")}</label>{c.processing_engine === "ai" && <span className="tag">{t("review.generated")}</span>}</div>
            <input id="f-title" className="input" value={c.title} maxLength={160} onChange={(e) => update({ title: e.target.value })} />
          </div>

          <div className="facts">
            <div>
              <label className="label" htmlFor="f-cat">{t("field.category")}</label>
              <select id="f-cat" className="select" value={c.category ?? ""} onChange={(e) => update({ category: e.target.value || null, subcategory: null })}>
                {!c.category && <option value="">—</option>}
                {CATEGORIES.map((cat) => <option key={cat.id} value={cat.id}>{cat.label[lang]}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="f-sub">{t("field.subcategory")}</label>
              <select id="f-sub" className="select" value={c.subcategory ?? ""} onChange={(e) => update({ subcategory: e.target.value || null })} disabled={!category?.subcategories.length}>
                <option value="">{t("field.anySub")}</option>
                {category?.subcategories.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </div>
          </div>

          <div>
            <div className="field-head"><label className="label" htmlFor="f-desc">{t("field.description")}</label>{generatedTag}</div>
            <textarea id="f-desc" className="textarea" rows={5} value={c.description} maxLength={4000} onChange={(e) => update({ description: e.target.value })} />
          </div>

          {c.translated_text && (
            <div>
              <div className="field-head"><span className="label">{t("field.translation")}</span><span className="tag">{t("review.generated")}</span></div>
              <div className="readonly-box" lang="en">{c.translated_text}</div>
            </div>
          )}

          <div>
            <div className="field-head"><label className="label" htmlFor="f-loc">{t("field.location")}</label><SourceTag source={c.location.text ? c.location.source : null} /></div>
            <input id="f-loc" className="input" value={c.location.text ?? ""} maxLength={500} placeholder={t("field.notProvided")} onChange={(e) => setLocationText(e.target.value)} />
            {c.location.coordinates && (
              <p className="help">
                <span className="tag" style={{ marginRight: 6 }}>{t("source.gps")}</span>
                {c.location.coordinates.lat.toFixed(5)}, {c.location.coordinates.lng.toFixed(5)}
                {c.location.coordinates.accuracy_m !== null && ` · ${t("loc.accuracy", { m: c.location.coordinates.accuracy_m })}`}
                {" · "}
                <button type="button" className="btn btn-ghost btn-sm" style={{ minHeight: 0, padding: "0 4px" }} onClick={() => update({ location: { ...c.location, coordinates: null, source: c.location.text ? c.location.source : null } })}>{t("loc.remove")}</button>
              </p>
            )}
          </div>

          <div className="facts">
            {FACT_FIELDS.map((f) => (
              <div key={f}>
                <div className="field-head"><label className="label" htmlFor={`f-${f}`}>{t(`field.${f}`)}</label><SourceTag source={c[f].source} /></div>
                <input id={`f-${f}`} className="input" value={c[f].value ?? ""} maxLength={500} placeholder={t("field.notProvided")} onChange={(e) => setFact(f, e.target.value)} />
              </div>
            ))}
          </div>

          {c.evidence_references.length > 0 && (
            <div>
              <span className="label">{t("field.evidence")}</span>
              <ul className="thumbs" style={{ listStyle: "none", padding: 0, marginTop: 0 }}>
                {c.evidence_references.map((id, i) => (
                  <li key={id} className="thumb" style={{ width: 96, height: 96 }}>
                    <a href={`/api/evidence/${id}`} target="_blank" rel="noopener noreferrer"><img src={`/api/evidence/${id}`} alt={`${t("field.evidence")} ${i + 1}`} loading="lazy" /></a>
                    <button type="button" className="thumb-remove no-print" aria-label={`${t("attach.remove")} ${i + 1}`} onClick={() => update({ evidence_references: c.evidence_references.filter((e) => e !== id) })}>
                      <svg width="12" height="12" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {c.description.trim() !== c.original_transcript.trim() && (
            <div>
              <div className="field-head"><span className="label">{t("field.original")}</span><span className="tag">{t(c.input_mode === "voice" ? "voice.listening" : "review.yourWords")}</span></div>
              <div className="readonly-box">{c.original_transcript}</div>
            </div>
          )}
        </div>
      </div>

      <aside className={`review-aside stack ${revealCls(3) ?? ""}`}>
        <div className="panel panel-pad stack">
          <div>
            <span className="label">{t("field.urgency")}</span>
            <UrgencyView c={c} />
          </div>
          {missing.length > 0 && (
            <>
              <hr className="divider" />
              <div>
                <span className="label">{t("field.missing")}</span>
                <ul className="reasons">{missing.map((m) => <li key={m} className="tag tag-warning">{t(`field.${m === "category" ? "category_missing" : m}` as MessageKey)}</li>)}</ul>
              </div>
            </>
          )}
          <hr className="divider" />
          <div>
            <span className="label">{t("field.department")}</span>
            <DepartmentView c={c} />
          </div>
          <p className="meta">{t("dept.notSubmitted")}</p>
        </div>

        <div className="panel panel-pad actions no-print">
          {(mode === "draft" || dirty) && (
            <button type="button" className="btn btn-primary btn-block" onClick={save} disabled={saving || busy || !c.category}>
              {saving ? t("action.saving") : mode === "draft" ? t("action.save") : t("action.saveChanges")}
            </button>
          )}
          {notice && <p className={`notice notice-${notice.tone}`} role={notice.tone === "error" ? "alert" : "status"}>{notice.text}</p>}
          <div className="actions-row">
            <button type="button" className="btn btn-secondary" onClick={download}>{t("action.download")}</button>
            <button type="button" className="btn btn-secondary" onClick={copy} aria-live="polite">{copied ? t("action.copied") : t("action.copy")}</button>
            {canShare && <button type="button" className="btn btn-secondary" onClick={share}>{t("action.share")}</button>}
            <button type="button" className="btn btn-secondary" onClick={print}>{t("action.print")}</button>
          </div>
          {onNew && <button type="button" className="btn btn-ghost btn-block" onClick={onNew}>{t("action.new")}</button>}
          {onDelete && <button type="button" className="btn btn-danger btn-block" onClick={onDelete}>{t("action.delete")}</button>}
        </div>
        {aside}
      </aside>
    </div>
  );
}
