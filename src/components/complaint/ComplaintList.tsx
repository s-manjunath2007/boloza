"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useApp } from "@/components/AppProvider";
import { getCategory } from "@/lib/taxonomy/categories";
import type { ComplaintRecord } from "@/lib/store/types";
import { StatusTag } from "./ComplaintReview";

/** Real persisted records only — the list is empty until the visitor saves something. */
export function ComplaintList() {
  const { t, lang } = useApp();
  const [records, setRecords] = useState<ComplaintRecord[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    fetch("/api/complaints", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j) => setRecords(j.complaints))
      .catch(() => setFailed(true));
  }, []);

  const fmt = new Intl.DateTimeFormat(lang === "en" ? "en-IN" : `${lang}-IN`, { dateStyle: "medium", timeStyle: "short" });

  return (
    <div className="container page">
      <div className="page-head">
        <h1>{t("list.title")}</h1>
        <p>{t("list.subtitle")}</p>
      </div>
      {failed ? (
        <p className="notice notice-error" role="alert">{t("list.error")}</p>
      ) : records === null ? (
        <p className="muted" aria-live="polite">{t("list.loading")}</p>
      ) : records.length === 0 ? (
        <div className="panel empty">
          <p>{t("list.empty")}</p>
          <Link className="btn btn-primary" href="/">{t("list.start")}</Link>
        </div>
      ) : (
        <ul className="c-list">
          {records.map(({ complaint: c, status, created_at }) => (
            <li key={c.complaint_id} className="c-item">
              <Link href={`/complaints/${c.complaint_id}`} className="c-link">
                <span className="c-title">{c.title}</span>
                <span className="row" style={{ justifyContent: "flex-end" }}>
                  <StatusTag status={status} />
                </span>
                <span className="c-meta">
                  <span>{getCategory(c.category)?.label[lang] ?? "—"}</span>
                  <span>{t("field.urgency")}: {t(`urgency.${c.urgency.level}`)}</span>
                  {c.location.text && <span>{c.location.text}</span>}
                  <time dateTime={created_at}>{fmt.format(new Date(created_at))}</time>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
