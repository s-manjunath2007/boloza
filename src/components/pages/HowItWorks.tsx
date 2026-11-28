"use client";

import Link from "next/link";
import { useApp } from "@/components/AppProvider";
import { CATEGORIES } from "@/lib/taxonomy/categories";
import { DEPARTMENTS, CITIES } from "@/lib/departments/directory";

export function HowItWorks() {
  const { t, lang } = useApp();
  return (
    <div className="container page">
      <article className="prose">
        <h1>{t("how.title")}</h1>
        <p style={{ marginTop: 12, fontSize: "1.0625rem" }}>{t("how.intro")}</p>

        <h2>{t("steps.title")}</h2>
        <ol className="steps">
          {(["steps.1", "steps.2", "steps.3", "steps.4"] as const).map((k) => <li key={k}>{t(k)}</li>)}
        </ol>

        <h2>{t("field.category")}</h2>
        <ul>
          {CATEGORIES.map((c) => <li key={c.id}>{c.label[lang]}</li>)}
        </ul>

        <h2>{t("how.ai.title")}</h2>
        <p>{t("how.ai.body")}</p>

        <h2 id="privacy">{t("how.privacy.title")}</h2>
        <ul>
          {(["how.privacy.1", "how.privacy.2", "how.privacy.3", "how.privacy.4", "how.privacy.5"] as const).map((k) => <li key={k}>{t(k)}</li>)}
        </ul>

        <h2 id="demo">{t("how.demo.title")}</h2>
        <p>{t("how.demo.body")}</p>

        <h2 id="authorities">{t("how.dept.title")}</h2>
        <p>{t("how.dept.body")}</p>
        <ul>
          {DEPARTMENTS.map((d) => (
            <li key={d.id}>
              <a href={d.homepage} target="_blank" rel="noopener noreferrer">{d.name}</a> — {CITIES.find((c) => c.id === d.cityId)?.name} · <span className="meta">{t("dept.verified", { d: d.verified_on })}</span>
            </li>
          ))}
        </ul>

        <p style={{ marginTop: 40 }}>
          <Link className="btn btn-primary" href="/">{t("nav.report")}</Link>
        </p>
      </article>
    </div>
  );
}
