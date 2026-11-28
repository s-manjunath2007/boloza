"use client";

/* eslint-disable @next/next/no-img-element */
import { useMemo, useState, useSyncExternalStore } from "react";
import { useApp } from "@/components/AppProvider";
import { CATEGORIES, getCategory } from "@/lib/taxonomy/categories";
import type { Complaint, ComplaintStatus, Fact, FactSource } from "@/lib/schema/complaint";
import type { MessageKey } from "@/lib/i18n/messages";
import { LANGUAGE_META } from "@/lib/languages";
import { formatComplaint, urgencyLevel } from "./format";

type FactKey = "landmark" | "duration" | "observed_date" | "frequency" | "reported_impact";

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

/** Priority with the rule-based reasons behind it, in plain language. */
export function UrgencyView({ c }: { c: Complaint }) {
  const { t } = useApp();
  const level = urgencyLevel(c);
  return (
    <div>
      <div className="urgency">
        <span className="urgency-bar" data-level={level} aria-hidden><span /><span /><span /></span>
        <strong style={{ fontWeight: 600 }}>{t(`urgency.${level}`)}</strong>
      </div>
      <p className="small" style={{ marginTop: 6 }}>
        {c.urgency.reasons.length ? t("urgency.why", { reasons: c.urgency.reasons.map((r) => t(`reason.${r}`)).join(", ") }) : t("urgency.whyLow")}
      </p>
      <p className="meta" style={{ marginTop: 4 }}>{t("urgency.basis")}</p>
    </div>
  );
}

function DepartmentView({ c }: { c: Complaint }) {
  const { t } = useApp();
  const d = c.suggested_department;
  if (!d) return <p className="small muted">{t("dept.unavailable")}</p>;
  return (
    <div className="dept-card">
      <p className="doc-label">{t("dept.suggested")}</p>
      <h4 className="dept-name">{d.name}</h4>
      <p className="small muted" style={{ marginTop: 4 }}>{t(d.basis === "map_city" ? "dept.basis.map_city" : "dept.basis.stated_city", { city: d.city })}</p>
      {d.caveat === "highway" && <p className="notice notice-warning small" style={{ marginTop: 8 }}>{t("dept.caveat.highway")}</p>}
      {d.note && <p className="meta" style={{ marginTop: 6 }}>{d.note}</p>}
      <div className="dept-links">
        <a href={d.homepage} target="_blank" rel="noopener noreferrer">{t("dept.homepage")} ↗</a>
        {d.grievance_url && <a href={d.grievance_url} target="_blank" rel="noopener noreferrer">{t("dept.grievance")} ↗</a>}
        {d.helpline && <span>{t("dept.helpline")}: <a href={`tel:${d.helpline}`}>{d.helpline}</a></span>}
      </div>
      <p className="meta" style={{ marginTop: 8 }}>{t("dept.verified", { d: d.verified_on })}</p>
    </div>
  );
}

function Section({ n, title, children, id }: { n: number; title: string; children: React.ReactNode; id?: string }) {
  return (
    <section className="doc-section" aria-labelledby={id}>
      <h3 className="doc-h" id={id}><span className="doc-n" aria-hidden>{n}</span>{title}</h3>
      {children}
    </section>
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

/**
 * The complaint as a document: numbered sections an official can read top to bottom, every
 * generated part editable in place, and provenance shown for each fact.
 */
export function ComplaintReview({ initial, mode, status, busy, onSave, onExported, onNew, onDelete, aside, reveal }: ReviewProps) {
  const { t, lang } = useApp();
  // Complaints saved before these fields existed simply have them empty.
  const normalize = (x: Complaint): Complaint => ({ ...x, requested_action: x.requested_action ?? null, potential_risk: x.potential_risk ?? null });
  const [c, setC] = useState<Complaint>(() => normalize(initial));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  // Optional timing details stay out of the document until they have a value or the citizen adds them.
  const [moreTiming, setMoreTiming] = useState(false);
  const canShare = useSyncExternalStore(
    () => () => {},
    () => typeof navigator.share === "function",
    () => false,
  );
  // A freshly loaded/saved record replaces local edits (React's "adjust state on prop change").
  const [shown, setShown] = useState(initial);
  if (shown !== initial) {
    setShown(initial);
    setC(normalize(initial));
    setDirty(false);
  }

  const category = getCategory(c.category);
  const out = useMemo(() => (c.original_language !== "auto" ? c.original_language : c.detected_language ?? lang), [c, lang]);
  const docLang = LANGUAGE_META[out].htmlLang;
  const update = (patch: Partial<Complaint>) => { setC((prev) => ({ ...prev, ...patch })); setDirty(true); setNotice(null); };
  const setFact = (f: FactKey, value: string) => {
    const v = value.trim() ? value : null;
    const next: Fact = { value: v, source: v === null ? null : v === initial[f].value ? initial[f].source : "edited" };
    update({ [f]: next } as Partial<Complaint>);
  };
  const setText = (f: "requested_action" | "potential_risk", value: string) => update({ [f]: value.trim() ? value : null } as Partial<Complaint>);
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
      requested_action: c.requested_action?.trim() || null,
      potential_risk: c.potential_risk?.trim() || null,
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

  const ai = c.processing_engine === "ai";
  const generatedTag = <span className="tag">{ai ? t("review.generated") : t("review.yourWords")}</span>;
  const revealCls = (n: number) => (reveal ? `reveal reveal-${n}` : "");
  const missing = c.missing_fields.filter((f) => (f === "category" ? !c.category : f === "location" ? !(c.location.text || c.location.coordinates) : !c[f].value));
  const date = new Date(c.created_at).toLocaleDateString(lang === "en" ? "en-IN" : `${lang}-IN`, { day: "numeric", month: "long", year: "numeric" });

  const factInput = (f: FactKey, label: MessageKey = `field.${f}`) => (
    <div className="doc-fact">
      <div className="field-head"><label className="doc-label" htmlFor={`f-${f}`}>{t(label)}</label><SourceTag source={c[f].source} /></div>
      <input id={`f-${f}`} className="doc-field" value={c[f].value ?? ""} maxLength={500} placeholder={t("field.notProvided")} onChange={(e) => setFact(f, e.target.value)} lang={docLang} />
    </div>
  );

  return (
    <div className="review-grid">
      <article className={`panel doc ${revealCls(1)}`} aria-labelledby="doc-title-label">
        <header className="doc-head">
          <p className="doc-kicker">
            <span>{t("doc.kind")}</span>
            {category && <><span aria-hidden>·</span><span>{category.label[lang]}</span></>}
          </p>
          <label id="doc-title-label" className="sr-only" htmlFor="f-title">{t("field.title")}</label>
          <textarea id="f-title" lang={docLang} className="doc-title doc-field" rows={1} value={c.title} maxLength={160} onChange={(e) => update({ title: e.target.value.replace(/\n/g, " ") })} />
          <dl className="doc-meta">
            <div><dt>{t("doc.reference")}</dt><dd>BZ-{c.complaint_id.slice(0, 8).toUpperCase()}</dd></div>
            <div><dt>{t("doc.date")}</dt><dd>{date}</dd></div>
            <div><dt>{t("doc.s.priority")}</dt><dd><span className="prio" data-level={urgencyLevel(c)}>{t(`urgency.${urgencyLevel(c)}`)}</span></dd></div>
            <div className="no-print"><dt className="sr-only">Status</dt><dd className="row" style={{ gap: 6 }}><StatusTag status={status} /><span className="tag tag-outline">{ai ? "AI" : t("engine.rules")}</span></dd></div>
          </dl>
          {mode === "draft" && <p className="doc-note no-print">{t("doc.draftNote")}</p>}
        </header>

        <div className={revealCls(2)}>
          <Section n={1} title={t("doc.s.complaint")} id="s-complaint">
            <div className="doc-row">
              <div>
                <label className="doc-label" htmlFor="f-cat">{t("field.category")}</label>
                <select id="f-cat" className="select" value={c.category ?? ""} onChange={(e) => update({ category: e.target.value || null, subcategory: null })}>
                  {!c.category && <option value="">—</option>}
                  {CATEGORIES.map((cat) => <option key={cat.id} value={cat.id}>{cat.label[lang]}</option>)}
                </select>
              </div>
              <div>
                <label className="doc-label" htmlFor="f-sub">{t("field.subcategory")}</label>
                <select id="f-sub" className="select" value={c.subcategory ?? ""} onChange={(e) => update({ subcategory: e.target.value || null })} disabled={!category?.subcategories.length}>
                  <option value="">{t("field.anySub")}</option>
                  {category?.subcategories.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
              </div>
            </div>
            <div className="field-head" style={{ marginTop: 14 }}><label className="doc-label" htmlFor="f-desc">{t("field.description")}</label>{generatedTag}</div>
            <textarea id="f-desc" lang={docLang} className="doc-body doc-field" rows={4} value={c.description} maxLength={4000} onChange={(e) => update({ description: e.target.value })} />
            {c.translated_text && (
              <div className="doc-english" lang="en">
                <div className="field-head"><span className="doc-label">{t("doc.english")}</span><span className="tag">{t("review.generated")}</span></div>
                <p>{c.translated_text}</p>
              </div>
            )}
          </Section>

          <Section n={2} title={t("doc.s.request")} id="s-request">
            <label className="sr-only" htmlFor="f-requested_action">{t("field.requested_action")}</label>
            <textarea id="f-requested_action" lang={docLang} className="doc-body doc-field" rows={2} value={c.requested_action ?? ""} maxLength={400} placeholder={t("field.notProvided")} onChange={(e) => setText("requested_action", e.target.value)} />
          </Section>

          <Section n={3} title={t("doc.s.location")} id="s-location">
            <div className="doc-facts">
              <div className="doc-fact doc-fact-wide">
                <div className="field-head"><label className="doc-label" htmlFor="f-loc">{t("field.location")}</label><SourceTag source={c.location.text ? c.location.source : null} /></div>
                <textarea id="f-loc" className="doc-field" rows={1} value={c.location.text ?? ""} maxLength={500} placeholder={t("field.notProvided")} onChange={(e) => setLocationText(e.target.value.replace(/\n/g, " "))} />
                {(c.location.area || c.location.city) && <p className="meta">{[c.location.area, c.location.city].filter(Boolean).join(", ")}</p>}
              </div>
              {factInput("landmark")}
            </div>
            {c.location.coordinates && (
              <p className="help">
                <span className="tag" style={{ marginRight: 6 }}>{t(c.location.source === "map" ? "source.map" : "source.gps")}</span>
                {c.location.coordinates.lat.toFixed(5)}, {c.location.coordinates.lng.toFixed(5)}
                {c.location.coordinates.accuracy_m !== null && ` · ${t("loc.accuracy", { m: c.location.coordinates.accuracy_m })}`}
                {" · "}
                <button type="button" className="btn btn-ghost btn-sm no-print" style={{ minHeight: 0, padding: "0 4px" }} onClick={() => update({ location: { ...c.location, coordinates: null, source: c.location.text ? c.location.source : null } })}>{t("loc.remove")}</button>
              </p>
            )}
          </Section>

          <Section n={4} title={t("doc.s.timing")} id="s-timing">
            <div className="doc-facts">
              {factInput("duration")}
              {(moreTiming || c.observed_date.value) && factInput("observed_date")}
              {(moreTiming || c.frequency.value) && factInput("frequency")}
            </div>
            {!moreTiming && !(c.observed_date.value && c.frequency.value) && (
              <button type="button" className="btn btn-ghost btn-sm doc-more no-print" onClick={() => setMoreTiming(true)}>+ {t("field.observed_date")} / {t("field.frequency")}</button>
            )}
          </Section>

          <Section n={5} title={t("doc.s.impact")} id="s-impact">
            <div className="doc-facts">
              {factInput("reported_impact", "impact.reported")}
              <div className="doc-fact doc-fact-wide">
                <div className="field-head"><label className="doc-label" htmlFor="f-potential_risk">{t("impact.potential")}</label>{ai && c.potential_risk && <span className="tag">{t("review.generated")}</span>}</div>
                <textarea id="f-potential_risk" lang={docLang} className="doc-field" rows={1} value={c.potential_risk ?? ""} maxLength={500} placeholder={t("field.notProvided")} onChange={(e) => setText("potential_risk", e.target.value)} />
              </div>
            </div>
          </Section>

          <Section n={6} title={t("doc.s.priority")} id="s-priority">
            <UrgencyView c={c} />
          </Section>

          <Section n={7} title={t("doc.s.evidence")} id="s-evidence">
            {c.evidence_references.length > 0 ? (
              <>
                <p className="small">{t("evidence.count", { n: c.evidence_references.length })}</p>
                <ul className="thumbs" style={{ listStyle: "none", padding: 0, marginTop: 8 }}>
                  {c.evidence_references.map((id, i) => (
                    <li key={id} className="thumb" style={{ width: 96, height: 96 }}>
                      <a href={`/api/evidence/${id}`} target="_blank" rel="noopener noreferrer"><img src={`/api/evidence/${id}`} alt={`${t("field.evidence")} ${i + 1}`} loading="lazy" /></a>
                      <button type="button" className="thumb-remove no-print" aria-label={`${t("attach.remove")} ${i + 1}`} onClick={() => update({ evidence_references: c.evidence_references.filter((e) => e !== id) })}>
                        <svg width="12" height="12" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="small muted">{t("evidence.none")}</p>
            )}
          </Section>

          <Section n={8} title={t("doc.s.channel")} id="s-channel">
            <DepartmentView c={c} />
          </Section>

          {c.description.trim() !== c.original_transcript.trim() && (
            <Section n={9} title={t("doc.s.original")} id="s-original">
              <blockquote className="doc-quote">{c.original_transcript}</blockquote>
            </Section>
          )}
        </div>

        <footer className="doc-footer">{t("doc.footer")}</footer>
      </article>

      <aside className={`review-aside stack ${revealCls(3)}`}>
        {missing.length > 0 && (
          <div className="panel panel-pad">
            <span className="label">{t("field.missing")}</span>
            <ul className="reasons">{missing.map((m) => <li key={m} className="tag tag-warning">{t(`field.${m === "category" ? "category_missing" : m}` as MessageKey)}</li>)}</ul>
          </div>
        )}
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
          <p className="meta">{t("dept.notSubmitted")}</p>
          {onNew && <button type="button" className="btn btn-ghost btn-block" onClick={onNew}>{t("action.new")}</button>}
          {onDelete && <button type="button" className="btn btn-danger btn-block" onClick={onDelete}>{t("action.delete")}</button>}
        </div>
        {aside}
      </aside>
    </div>
  );
}
