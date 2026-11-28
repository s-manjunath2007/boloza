import { getCategory } from "@/lib/taxonomy/categories";
import type { Complaint } from "@/lib/schema/complaint";
import type { Lang } from "@/lib/languages";
import type { MessageKey } from "@/lib/i18n/messages";

type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** Boloza uses three levels; complaints saved before that may still say "critical", shown as High. */
export function urgencyLevel(c: Pick<Complaint, "urgency">): "low" | "medium" | "high" {
  return c.urgency.level === "critical" ? "high" : c.urgency.level;
}

export function locationText(c: Complaint, t: T): string | null {
  const parts: string[] = [];
  if (c.location.text) parts.push(c.location.text);
  const place = [c.location.area, c.location.city].filter((p) => p && !c.location.text?.includes(p));
  if (place.length) parts.push(place.join(", "));
  if (c.location.coordinates) parts.push(t("field.coordinates", { lat: c.location.coordinates.lat.toFixed(5), lng: c.location.coordinates.lng.toFixed(5) }));
  return parts.length ? parts.join(" · ") : null;
}

/**
 * Plain-text complaint for download, copy and share, in the same numbered sections as the
 * on-screen document. States clearly that it was not submitted anywhere.
 */
export function formatComplaint(c: Complaint, t: T, lang: Lang): string {
  const cat = getCategory(c.category);
  const none = t("field.notProvided");
  const lines: string[] = [];
  const section = (n: number, title: string) => lines.push("", `${n}. ${title.toUpperCase()}`);
  const kv = (label: string, value: string | null | undefined) => lines.push(`${label}: ${value?.trim() ? value : none}`);
  const level = urgencyLevel(c);
  const date = new Date(c.created_at).toLocaleDateString(lang === "en" ? "en-IN" : `${lang}-IN`, { day: "numeric", month: "long", year: "numeric" });

  lines.push(t("doc.kind").toUpperCase(), c.title, "=".repeat(Math.min(60, Math.max(8, [...c.title].length))));
  lines.push(`${t("doc.reference")}: BZ-${c.complaint_id.slice(0, 8).toUpperCase()}   ${t("doc.date")}: ${date}`);
  if (cat) lines.push(`${t("field.category")}: ${cat.label[lang]}${cat.label.en !== cat.label[lang] ? ` (${cat.label.en})` : ""}`);
  lines.push(`${t("doc.s.priority")}: ${t(`urgency.${level}`)}`);

  section(1, t("doc.s.complaint"));
  lines.push(c.description);
  if (c.translated_text) lines.push("", `${t("doc.english")}:`, c.translated_text);

  section(2, t("doc.s.request"));
  lines.push(c.requested_action?.trim() || none);

  section(3, t("doc.s.location"));
  kv(t("field.location"), locationText(c, t));
  if (c.landmark.value) kv(t("field.landmark"), c.landmark.value);

  section(4, t("doc.s.timing"));
  kv(t("field.duration"), c.duration.value);
  if (c.observed_date.value) kv(t("field.observed_date"), c.observed_date.value);
  if (c.frequency.value) kv(t("field.frequency"), c.frequency.value);

  section(5, t("doc.s.impact"));
  kv(t("impact.reported"), c.reported_impact.value);
  if (c.potential_risk?.trim()) kv(t("impact.potential"), c.potential_risk);

  section(6, t("doc.s.priority"));
  lines.push(t(`urgency.${level}`));
  lines.push(c.urgency.reasons.length ? t("urgency.why", { reasons: c.urgency.reasons.map((r) => t(`reason.${r}`)).join(", ") }) : t("urgency.whyLow"));
  lines.push(t("urgency.basis"));

  section(7, t("doc.s.evidence"));
  lines.push(c.evidence_references.length ? t("evidence.count", { n: c.evidence_references.length }) : t("evidence.none"));

  section(8, t("doc.s.channel"));
  const d = c.suggested_department;
  if (d) {
    lines.push(`${t("dept.suggested")}: ${d.name}`);
    lines.push(t(d.basis === "map_city" ? "dept.basis.map_city" : "dept.basis.stated_city", { city: d.city }));
    if (d.caveat === "highway") lines.push(t("dept.caveat.highway"));
    if (d.note) lines.push(d.note);
    lines.push(`${t("dept.homepage")}: ${d.homepage}`);
    if (d.grievance_url) lines.push(`${t("dept.grievance")}: ${d.grievance_url}`);
    if (d.helpline) lines.push(`${t("dept.helpline")}: ${d.helpline}`);
    lines.push(t("dept.verified", { d: d.verified_on }));
  } else lines.push(t("dept.unavailable"));

  if (c.description.trim() !== c.original_transcript.trim()) {
    section(9, t("doc.s.original"));
    lines.push(c.original_transcript);
  }

  lines.push("", "—", t("doc.footer"));
  return lines.join("\n");
}
