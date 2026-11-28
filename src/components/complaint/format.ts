import { getCategory, COMPLAINT_FIELDS } from "@/lib/taxonomy/categories";
import type { Complaint } from "@/lib/schema/complaint";
import type { Lang } from "@/lib/languages";
import type { MessageKey } from "@/lib/i18n/messages";

type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

export function locationText(c: Complaint, t: T): string | null {
  const parts: string[] = [];
  if (c.location.text) parts.push(c.location.text);
  if (c.location.coordinates) parts.push(t("field.coordinates", { lat: c.location.coordinates.lat.toFixed(5), lng: c.location.coordinates.lng.toFixed(5) }));
  return parts.length ? parts.join(" · ") : null;
}

/** Plain-text complaint for download, copy and share. States clearly that it was not submitted anywhere. */
export function formatComplaint(c: Complaint, t: T, lang: Lang): string {
  const cat = getCategory(c.category);
  const lines: string[] = [];
  lines.push(c.title, "=".repeat(Math.min(60, Math.max(8, c.title.length))), "");
  if (cat) lines.push(`${t("field.category")}: ${cat.label[lang]}${cat.label.en !== cat.label[lang] ? ` (${cat.label.en})` : ""}`);
  lines.push(`${t("field.urgency")}: ${t(`urgency.${c.urgency.level}`)}`);
  const loc = locationText(c, t);
  lines.push(`${t("field.location")}: ${loc ?? t("field.notProvided")}`);
  for (const f of COMPLAINT_FIELDS) {
    if (f === "location") continue;
    const v = c[f].value;
    if (v) lines.push(`${t(`field.${f}`)}: ${v}`);
  }
  lines.push("", `${t("field.description")}:`, c.description);
  if (c.translated_text) lines.push("", `${t("field.translation")}:`, c.translated_text);
  if (c.description.trim() !== c.original_transcript.trim()) lines.push("", `${t("field.original")}:`, c.original_transcript);
  if (c.urgency.reasons.length) lines.push("", `${t("field.urgency")}: ${c.urgency.reasons.map((r) => t(`reason.${r}`)).join(", ")}`);
  if (c.evidence_references.length) lines.push(`${t("field.evidence")}: ${c.evidence_references.length}`);
  if (c.suggested_department) {
    const d = c.suggested_department;
    lines.push("", `${t("field.department")}: ${d.name}`, `${t("dept.homepage")}: ${d.homepage}`);
    if (d.grievance_url) lines.push(`${t("dept.grievance")}: ${d.grievance_url}`);
    if (d.helpline) lines.push(`${t("dept.helpline")}: ${d.helpline}`);
  }
  lines.push("", "—", `Prepared with Boloza · ${new Date(c.created_at).toLocaleDateString(lang === "en" ? "en-IN" : `${lang}-IN`)} · ID ${c.complaint_id.slice(0, 8)}`);
  lines.push(t("dept.notSubmitted"));
  return lines.join("\n");
}
