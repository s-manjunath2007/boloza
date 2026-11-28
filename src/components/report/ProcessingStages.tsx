"use client";

import { useApp } from "@/components/AppProvider";
import { STAGES, type Stage } from "@/lib/pipeline/stages";

export type StageStatus = "pending" | "active" | "done" | "error";
export type StageMap = Record<Stage, StageStatus>;

export const initialStages = (): StageMap => Object.fromEntries(STAGES.map((s) => [s, "pending"])) as StageMap;

const Check = () => (
  <svg className="stage-check" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);

/**
 * Stage list driven entirely by server events: a step shows as active only after the server says
 * it started and as done only after the server says it finished. No timers, no fake progress.
 */
export function ProcessingStages({ stages, only }: { stages: StageMap; only?: Stage[] }) {
  const { t } = useApp();
  const list = only ?? STAGES;
  return (
    <ol className="stages" aria-label={t("stage.heading")}>
      {list.map((s) => {
        const st = stages[s];
        return (
          <li key={s} className="stage" data-status={st} aria-current={st === "active" ? "step" : undefined}>
            <span className="stage-mark">{st === "done" ? <Check /> : <span className="dot" />}</span>
            <span>
              {t(`stage.${s}`)}
              <span className="sr-only">{st === "done" ? " ✓" : st === "active" ? " …" : ""}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
