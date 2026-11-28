"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useApp } from "@/components/AppProvider";
import type { Complaint, ComplaintEdit } from "@/lib/schema/complaint";
import type { ComplaintEvent, ComplaintRecord } from "@/lib/store/types";
import { ComplaintReview } from "./ComplaintReview";

export function ComplaintDetail({ id }: { id: string }) {
  const { t, lang } = useApp();
  const router = useRouter();
  const isNew = useSearchParams().get("new") === "1";
  const [record, setRecord] = useState<ComplaintRecord | null>(null);
  const [events, setEvents] = useState<ComplaintEvent[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "missing" | "error">("loading");

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/complaints/${id}`, { cache: "no-store" });
      if (res.status === 404 || res.status === 401) return setState("missing");
      if (!res.ok) return setState("error");
      const json = await res.json();
      setRecord(json.record);
      setEvents(json.events);
      setState("ready");
    } catch {
      setState("error");
    }
  }, [id]);
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/complaints/${id}`, { cache: "no-store" })
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 404 || res.status === 401) return setState("missing");
        if (!res.ok) return setState("error");
        const json = await res.json();
        if (cancelled) return;
        setRecord(json.record);
        setEvents(json.events);
        setState("ready");
      })
      .catch(() => !cancelled && setState("error"));
    return () => {
      cancelled = true;
    };
  }, [id]);

  const patch = async (body: { edit?: ComplaintEdit; mark?: "exported"; export_format?: string }) => {
    const res = await fetch(`/api/complaints/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) return false;
    await load();
    return true;
  };

  const save = (c: Complaint) =>
    patch({
      edit: {
        category: c.category, subcategory: c.subcategory, title: c.title, description: c.description,
        requested_action: c.requested_action ?? null, potential_risk: c.potential_risk ?? null, location: c.location,
        landmark: c.landmark, duration: c.duration, observed_date: c.observed_date, frequency: c.frequency,
        reported_impact: c.reported_impact, evidence_references: c.evidence_references,
      },
    });

  const remove = async () => {
    if (!window.confirm(t("action.confirmDelete"))) return;
    const res = await fetch(`/api/complaints/${id}`, { method: "DELETE" });
    if (res.ok) router.push("/complaints");
  };

  const fmt = new Intl.DateTimeFormat(lang === "en" ? "en-IN" : `${lang}-IN`, { dateStyle: "medium", timeStyle: "short" });

  return (
    <div className="container page">
      <p className="no-print" style={{ marginBottom: 16 }}>
        <Link href="/complaints" className="btn btn-ghost btn-sm" style={{ paddingLeft: 4 }}>← {t("action.back")}</Link>
      </p>
      {state === "loading" && <p className="muted" aria-live="polite">{t("list.loading")}</p>}
      {state === "missing" && <div className="panel empty"><p>{t("detail.notFound")}</p><Link className="btn btn-primary" href="/">{t("list.start")}</Link></div>}
      {state === "error" && <p className="notice notice-error" role="alert">{t("list.error")}</p>}
      {state === "ready" && record && (
        <>
          <h1 className="sr-only">{record.complaint.title}</h1>
          {isNew && <p className="notice notice-success reveal" role="status" style={{ marginBottom: 20 }}>{t("saved.note")}</p>}
          <ComplaintReview
            initial={record.complaint}
            mode="saved"
            status={record.status}
            onSave={save}
            onExported={(format) => void patch({ mark: "exported", export_format: format })}
            onNew={() => router.push("/")}
            onDelete={remove}
            aside={
              <div className="panel panel-pad no-print">
                <span className="label">{t("detail.activity")}</span>
                <ol className="timeline">
                  {events.map((e) => (
                    <li key={e.id}>
                      <span>{t(`event.${e.type}`)}</span>
                      <time className="meta" dateTime={e.created_at}>{fmt.format(new Date(e.created_at))}</time>
                    </li>
                  ))}
                </ol>
                {!isNew && <p className="meta" style={{ marginTop: 12 }}>{t("saved.note")}</p>}
              </div>
            }
          />
        </>
      )}
    </div>
  );
}
