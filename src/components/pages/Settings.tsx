"use client";

import { useState } from "react";
import { useApp } from "@/components/AppProvider";
import { LanguageSelect, ThemeToggle } from "@/components/Controls";

export function Settings() {
  const { t, status } = useApp();
  const [deleting, setDeleting] = useState(false);
  const [result, setResult] = useState<"ok" | "error" | null>(null);

  const deleteAll = async () => {
    if (!window.confirm(t("settings.confirmAll"))) return;
    setDeleting(true);
    setResult(null);
    try {
      const res = await fetch("/api/complaints", { cache: "no-store" });
      const { complaints } = await res.json();
      for (const r of complaints) {
        const del = await fetch(`/api/complaints/${r.complaint.complaint_id}`, { method: "DELETE" });
        if (!del.ok && del.status !== 404) throw new Error("delete");
      }
      setResult("ok");
    } catch {
      setResult("error");
    } finally {
      setDeleting(false);
    }
  };

  const on = (v: boolean) => <span className={`tag ${v ? "tag-success" : ""}`}>{v ? t("settings.on") : t("settings.off")}</span>;

  return (
    <div className="container page">
      <div className="page-head"><h1>{t("settings.title")}</h1></div>

      <section className="settings-section">
        <h2 className="small" style={{ fontSize: "var(--fs-small)" }}>{t("settings.language")}</h2>
        <div style={{ maxWidth: 360 }}>
          <LanguageSelect id="lang-settings" />
          <p className="help">{t("settings.languageHelp")}</p>
        </div>
      </section>

      <section className="settings-section">
        <h2 style={{ fontSize: "var(--fs-small)" }}>{t("settings.appearance")}</h2>
        <div><ThemeToggle /></div>
      </section>

      <section className="settings-section">
        <h2 style={{ fontSize: "var(--fs-small)" }}>{t("settings.services")}</h2>
        <div style={{ maxWidth: 480 }}>
          <div className="kv"><span>{t("settings.ai")}</span>{on(status.ai)}</div>
          <div className="kv"><span>{t("settings.speech")}</span>{on(status.speech)}</div>
          <div className="kv"><span>{t("settings.storage")}</span><span className={`tag ${status.storage === "unavailable" ? "" : "tag-success"}`}>{{ supabase: "Supabase", postgres: "PostgreSQL", file: "Local file", unavailable: t("settings.off") }[status.storage]}</span></div>
          {status.demo && <p className="notice notice-warning" style={{ marginTop: 12 }}>{t("demo.explain")}</p>}
        </div>
      </section>

      <section className="settings-section">
        <h2 style={{ fontSize: "var(--fs-small)" }}>{t("settings.data")}</h2>
        <div className="stack-sm" style={{ maxWidth: 480 }}>
          <p className="small muted">{t("settings.dataBody")}</p>
          <div><button type="button" className="btn btn-danger" onClick={deleteAll} disabled={deleting}>{t("settings.deleteAll")}</button></div>
          {result === "ok" && <p className="notice notice-success" role="status">{t("settings.deleted")}</p>}
          {result === "error" && <p className="notice notice-error" role="alert">{t("err.internal")}</p>}
        </div>
      </section>
    </div>
  );
}
