import { describe, expect, it, vi } from "vitest";
import { cleanExtraction, dedupeSentences, hasDurationUnit, inventedNumbers, isBareNumber, similarity, validateExtraction } from "@/lib/pipeline/quality";
import { extractChecked, runPipeline, type PipelineEvent } from "@/lib/pipeline/pipeline";
import { computeUrgency, mentionsHighway } from "@/lib/pipeline/rules";
import { findCity } from "@/lib/departments/directory";
import { getCategory } from "@/lib/taxonomy/categories";
import { ComplaintSchema, type Complaint } from "@/lib/schema/complaint";
import { RuleBasedExtractionProvider } from "@/lib/providers/extraction/rules";
import type { Extraction, ExtractionProvider } from "@/lib/providers/extraction/types";
import { ProviderError } from "@/lib/providers/http";
import { formatComplaint } from "@/components/complaint/format";
import { translate, type MessageKey } from "@/lib/i18n/messages";
import { VoiceActivityDetector } from "@/lib/vad";
import { frameRms, zeroCrossingRate } from "@/lib/audio";

/* The citizen reports from the task, verbatim. */
const CASE1 = "Bro, ನಮ್ಮ ಬೆಂಗಳೂರಿನ Reva University ಕಾಲೇಜಿನ ಪಕ್ಕದಲ್ಲಿ highway-ದಲ್ಲಿ ತುಂಬಾ ಗುಣಿಗಳು ಇದ್ದಾವೆ. ಆ ಗುಣಿಗಳಿಂದ ತುಂಬಾ ಅಪಘಾತಗಳು ಆಗಿವೆ.";
const CASE2 = "In Reva University, street lights are not working.";
const CASE3 = "There is a drainage problem.";

const ext = (over: Partial<Extraction> = {}): Extraction => ({
  title: "Streetlights not working at Reva University",
  description: "The streetlights at Reva University are reported to be not working.",
  translated_text: null,
  location_text: "Reva University",
  area: null,
  city: null,
  landmark: null,
  duration: null,
  observed_date: null,
  frequency: null,
  reported_impact: null,
  requested_action: "Please inspect and repair the streetlights.",
  potential_risk: "The unlit area may be unsafe for pedestrians and riders after dark.",
  hazard_signals: [],
  ...over,
});

const collect = async (g: AsyncGenerator<PipelineEvent>) => {
  const out: PipelineEvent[] = [];
  for await (const e of g) out.push(e);
  return out;
};
const finalDraft = (events: PipelineEvent[]): Complaint => {
  const last = events.at(-1)!;
  if (last.type !== "result" && last.type !== "clarify") throw new Error(`pipeline ended with ${JSON.stringify(last)}`);
  return last.draft;
};
const req = (text: string) => ({ text, language: "auto" as const, input_mode: "text" as const, location: null, landmark: null, evidence_references: [] });
const t = (key: MessageKey, vars?: Record<string, string | number>) => translate("en", key, vars);

function fakeAI(classify: Awaited<ReturnType<ExtractionProvider["classify"]>>, extract: ExtractionProvider["extract"]): ExtractionProvider {
  return { name: "Fake AI", engine: "ai", classify: async () => classify, extract };
}

/* -------------------------------------------------------------------------- */
/* Honesty and quality checks on generated text                                */
/* -------------------------------------------------------------------------- */

describe("quality checks", () => {
  it("rejects numbers the citizen never said (invented accident counts, dates, durations)", () => {
    expect(inventedNumbers("At least 5 accidents have occurred.", CASE1)).toEqual(["5"]);
    expect(inventedNumbers("The lights have been off for 3 weeks.", CASE2)).toEqual(["3"]);
    // Numbers the citizen said — as digits, Indic digits or words — are fine.
    expect(inventedNumbers("Potholes in Jayanagar 4th Block", "ಜಯನಗರ ೪ನೇ ಬ್ಲಾಕ್")).toEqual([]);
    expect(inventedNumbers("For 2 weeks", "for two weeks")).toEqual([]);
    expect(inventedNumbers("on 100 Feet Road", "100 feet road")).toEqual([]);
  });

  it("flags copied, repetitive, wrong-language, slangy and 'verified' output", () => {
    const src = { source: CASE2, outputLanguage: "en" as const };
    expect(validateExtraction(ext(), src)).toEqual([]);
    expect(validateExtraction(ext({ description: "In Reva University, street lights are not working." }), src).join(" ")).toMatch(/copies/);
    expect(validateExtraction(ext({ description: "Streetlights are not working. Streetlights are not working." }), src).join(" ")).toMatch(/repeats/);
    expect(validateExtraction(ext({ description: "ರೇವಾ ವಿಶ್ವವಿದ್ಯಾಲಯದಲ್ಲಿ ಬೀದಿ ದೀಪಗಳು ಕೆಲಸ ಮಾಡುತ್ತಿಲ್ಲ." }), src).join(" ")).toMatch(/English/);
    expect(validateExtraction(ext({ title: "Bro, lights are off" }), src).join(" ")).toMatch(/informal/);
    expect(validateExtraction(ext({ description: "Officials have confirmed that the streetlights at Reva University are faulty." }), src).join(" ")).toMatch(/verified/);
    expect(validateExtraction(ext({ description: "Five streetlights at Reva University have failed, according to 12 residents." }), src).join(" ")).toMatch(/numbers/);
  });

  it("catches the failure modes seen in live runs (invented states, filler, unstated people, stray scripts)", () => {
    const drain = { source: CASE3, outputLanguage: "en" as const };
    const base = ext({ title: "Drainage problem reported", description: "The complainant reports a drainage problem.", location_text: null, requested_action: "Please inspect the drainage.", potential_risk: null });
    expect(validateExtraction(base, drain)).toEqual([]);
    expect(validateExtraction({ ...base, title: "Blocked drainage issue" }, drain).join(" ")).toMatch(/blocked/);
    expect(validateExtraction({ ...base, description: "The complainant reports a drainage problem. The complaint concerns drainage." }, drain).join(" ")).toMatch(/filler/);
    expect(validateExtraction({ ...base, description: "The complainant reports a drainage problem. No specific location or details were provided." }, drain).join(" ")).toMatch(/did not provide/);
    expect(validateExtraction({ ...base, description: "The complainant reports a drainage problem affecting residents." }, drain).join(" ")).toMatch(/residents/);
    expect(validateExtraction({ ...base, description: "The issue has been observed recently near the drain." }, drain).join(" ")).toMatch(/observed|recently/);
    expect(validateExtraction(ext({ title: "Reva University ಹೈವೇ上的 ಗುಂಡಿಗಳು" }), { source: CASE1, outputLanguage: "kn" }).join(" ")).toMatch(/unrelated script/);
  });

  it("requires every text field in the complaint's language", () => {
    const kn = ext({
      title: "Reva University ಬಳಿ ಗುಂಡಿಗಳು",
      description: "ಬೆಂಗಳೂರಿನ Reva University ಬಳಿಯ ಹೆದ್ದಾರಿಯಲ್ಲಿ ಹಲವು ಗುಂಡಿಗಳಿವೆ.",
      requested_action: "Please inspect and repair the potholes on this stretch.",
      potential_risk: null,
    });
    expect(validateExtraction(kn, { source: CASE1, outputLanguage: "kn" }).join(" ")).toMatch(/requested_action must be written in the kn/);
  });

  it("accepts a Kannada complaint that keeps English place names", () => {
    const kn = ext({
      title: "Reva University ಬಳಿಯ ಹೆದ್ದಾರಿಯಲ್ಲಿ ಗುಂಡಿಗಳು",
      description: "ಬೆಂಗಳೂರಿನ Reva University ಬಳಿಯ ಹೆದ್ದಾರಿಯಲ್ಲಿ ಹಲವು ಗುಂಡಿಗಳಿವೆ. ದೂರುದಾರರ ಪ್ರಕಾರ, ಈ ಗುಂಡಿಗಳಿಂದ ಹಲವು ಅಪಘಾತಗಳು ಸಂಭವಿಸಿವೆ.",
      translated_text: "Potholes on the highway near Reva University, Bengaluru. According to the complainant, several accidents have occurred because of them.",
      requested_action: "ದಯವಿಟ್ಟು ಗುಂಡಿಗಳನ್ನು ಪರಿಶೀಲಿಸಿ ತುರ್ತಾಗಿ ದುರಸ್ತಿ ಮಾಡಿ.",
      potential_risk: null,
    });
    expect(validateExtraction(kn, { source: CASE1, outputLanguage: "kn" })).toEqual([]);
  });

  it("cleans accepted output: no repeated sentences, no unit-less durations", () => {
    expect(dedupeSentences("Water leaks. Water leaks. It is wasted.")).toBe("Water leaks. It is wasted.");
    const cleaned = cleanExtraction(ext({ duration: "6", description: "A. A." }));
    expect(cleaned.duration).toBeNull();
    expect(cleaned.description).toBe("A.");
    expect(cleanExtraction(ext({ duration: "6 days" })).duration).toBe("6 days");
    expect(cleanExtraction(ext({ duration: "ಎರಡು ವಾರಗಳಿಂದ" })).duration).toBe("ಎರಡು ವಾರಗಳಿಂದ");
  });

  it("recognises durations with and without units", () => {
    for (const d of ["6 days", "two weeks", "since Monday", "3 महीने से", "ಎರಡು ವಾರಗಳಿಂದ", "ఒక నెల నుండి"]) expect(hasDurationUnit(d)).toBe(true);
    for (const d of ["6", "", null]) expect(hasDurationUnit(d)).toBe(false);
    expect(isBareNumber("6")).toBe(true);
    expect(isBareNumber("೬")).toBe(true);
    expect(isBareNumber("6 days")).toBe(false);
  });

  it("measures similarity between texts", () => {
    expect(similarity(CASE2, CASE2)).toBe(1);
    expect(similarity(CASE2, "The streetlights at Reva University are reported to be not working.")).toBeLessThan(0.85);
  });
});

describe("extractChecked — never silently accepts bad AI output", () => {
  const input = { text: CASE2, category: getCategory("streetlights")!, subcategory: null, outputLanguage: "en" as const };

  it("sends a failing answer back once, with the reasons, and uses the corrected answer", async () => {
    const extract = vi.fn()
      .mockResolvedValueOnce(ext({ description: "Officials confirmed 4 lights are completely off." }))
      .mockResolvedValueOnce(ext());
    const out = await extractChecked(fakeAI({ is_civic_issue: true, category: "streetlights", subcategory: null, detected_language: "en", confidence: "high" }, extract), input);
    expect(out.description).toBe(ext().description);
    expect(extract).toHaveBeenCalledTimes(2);
    expect(extract.mock.calls[1][0].feedback.join(" ")).toMatch(/numbers|verified/);
  });

  it("raises an error when the second answer also fails", async () => {
    const extract = vi.fn().mockResolvedValue(ext({ description: "In Reva University, street lights are not working." }));
    await expect(
      extractChecked(fakeAI({ is_civic_issue: true, category: "streetlights", subcategory: null, detected_language: "en", confidence: "high" }, extract), input),
    ).rejects.toBeInstanceOf(ProviderError);
  });

  it("falls back to an English complaint when the Kannada write-up fails twice, instead of failing", async () => {
    const bad = ext({ title: "ಗುಂಡಿಗಳು上的", description: "ಹೆದ್ದಾರಿಯಲ್ಲಿ ಗುಂಡಿಗಳಿವೆ上的.", requested_action: null, potential_risk: null });
    const english = ext({ title: "Potholes on the highway near Reva University", description: "According to the complainant, there are several potholes on the highway near Reva University in Bengaluru.", requested_action: "Please inspect and repair the potholes.", potential_risk: null, translated_text: "should be dropped" });
    const extract = vi.fn().mockResolvedValueOnce(bad).mockResolvedValueOnce(bad).mockResolvedValueOnce(english);
    const out = await extractChecked(
      fakeAI({ is_civic_issue: true, category: "roads", subcategory: null, detected_language: "kn", confidence: "high" }, extract),
      { text: CASE1, category: getCategory("roads")!, subcategory: null, outputLanguage: "kn" },
    );
    expect(extract).toHaveBeenCalledTimes(3);
    expect(extract.mock.calls[2][0].outputLanguage).toBe("en");
    expect(out.title).toBe(english.title);
    expect(out.translated_text).toBeNull();
  });

  it("does not apply AI writing checks to the rule-based engine (it keeps the citizen's words by design)", async () => {
    const out = await extractChecked(new RuleBasedExtractionProvider(), input);
    expect(out.description).toBe(CASE2);
  });
});

/* -------------------------------------------------------------------------- */
/* The three regression cases through the full pipeline                        */
/* -------------------------------------------------------------------------- */

describe("TEST CASE 1 — Kannada-English pothole complaint", () => {
  const provider = fakeAI(
    { is_civic_issue: true, category: "roads", subcategory: "pothole", detected_language: "kn", confidence: "high" },
    async () =>
      ext({
        title: "Reva University ಬಳಿಯ ಹೆದ್ದಾರಿಯಲ್ಲಿ ಗುಂಡಿಗಳು",
        description: "ಬೆಂಗಳೂರಿನ Reva University ಬಳಿಯ ಹೆದ್ದಾರಿಯಲ್ಲಿ ಹಲವು ಗುಂಡಿಗಳಿವೆ. ದೂರುದಾರರ ಪ್ರಕಾರ, ಈ ಗುಂಡಿಗಳಿಂದ ಹಲವು ಅಪಘಾತಗಳು ಸಂಭವಿಸಿವೆ.",
        translated_text: "Potholes on the highway near Reva University, Bengaluru. According to the complainant, several accidents have occurred because of them.",
        location_text: "Reva University ಪಕ್ಕದ highway",
        city: "ಬೆಂಗಳೂರಿನ",
        reported_impact: "ಹಲವು ಅಪಘಾತಗಳಾಗಿವೆ ಎಂದು ದೂರುದಾರರು ತಿಳಿಸಿದ್ದಾರೆ",
        requested_action: "ದಯವಿಟ್ಟು ಗುಂಡಿಗಳನ್ನು ಪರಿಶೀಲಿಸಿ ದುರಸ್ತಿ ಮಾಡಿ.",
        potential_risk: null,
        hazard_signals: ["accident_reported"],
      }),
  );

  it("produces a grounded, honest roads complaint with an explained High priority", async () => {
    const d = finalDraft(await collect(runPipeline(req(CASE1), { provider })));
    expect(d.category).toBe("roads");
    expect(d.location.text).toContain("Reva University");
    expect(d.duration.value).toBeNull(); // never invented
    expect(d.urgency).toMatchObject({ level: "high", reasons: ["accident_reported"] });
    expect(d.requested_action).toMatch(/ದುರಸ್ತಿ/);
    // Citizen-reported accidents stay a report, and no count is invented.
    expect(inventedNumbers(`${d.description} ${d.translated_text}`, CASE1)).toEqual([]);
    expect(d.translated_text).toMatch(/According to the complainant/);
  });

  it("finds Bengaluru from 'ಬೆಂಗಳೂರಿನ' and labels the authority as a suggestion with a highway caveat", async () => {
    const d = finalDraft(await collect(runPipeline(req(CASE1), { provider })));
    expect(d.suggested_department).toMatchObject({ id: "gba", city: "Bengaluru", basis: "stated_city", caveat: "highway" });
  });

  it("asks how long the problem has existed — not for a landmark it already has", async () => {
    const d = finalDraft(await collect(runPipeline(req(CASE1), { provider })));
    expect(d.clarification_question?.field).toBe("duration");
  });
});

describe("TEST CASE 2 — English streetlight complaint", () => {
  const provider = fakeAI(
    { is_civic_issue: true, category: "streetlights", subcategory: "not_working", detected_language: "en", confidence: "high" },
    async () => ext(),
  );

  it("keeps the location as stated, invents no street, city or duration, and rates Medium", async () => {
    const d = finalDraft(await collect(runPipeline(req(CASE2), { provider })));
    expect(d.category).toBe("streetlights");
    expect(d.location).toMatchObject({ text: "Reva University", city: null, source: "stated" });
    expect(d.duration.value).toBeNull();
    expect(d.urgency).toMatchObject({ level: "medium", reasons: ["poor_visibility_at_night"] });
    // No city was named, so no authority is guessed.
    expect(d.suggested_department).toBeNull();
    expect(d.department_source).toBe("unavailable");
  });

  it("labels the safety impact as potential, not as a reported incident", async () => {
    const d = finalDraft(await collect(runPipeline(req(CASE2), { provider })));
    expect(d.reported_impact.value).toBeNull();
    expect(d.potential_risk).toMatch(/may/);
    expect(d.urgency.reasons).not.toContain("accident_reported");
    expect(d.urgency.reasons).not.toContain("injury_reported");
  });
});

describe("TEST CASE 3 — missing information", () => {
  it("recognises drainage and asks for the area instead of inventing one (rule-based engine)", async () => {
    const d = finalDraft(await collect(runPipeline(req(CASE3), { provider: new RuleBasedExtractionProvider() })));
    expect(d.category).toBe("drainage");
    expect(d.location.text).toBeNull();
    expect(d.clarification_question).toMatchObject({ field: "location", required: true, question: "Which area or street is this in?" });
  });

  it("does the same with the AI engine, dropping any location the model makes up", async () => {
    const provider = fakeAI(
      { is_civic_issue: true, category: "drainage", subcategory: null, detected_language: "en", confidence: "medium" },
      async () => ext({ title: "Drainage problem reported", description: "A drainage problem has been reported by the citizen.", location_text: "MG Road", requested_action: "Please inspect the drain.", potential_risk: null }),
    );
    const d = finalDraft(await collect(runPipeline(req(CASE3), { provider })));
    expect(d.location.text).toBeNull();
    expect(d.clarification_question?.field).toBe("location");
  });
});

/* -------------------------------------------------------------------------- */
/* Urgency, authority matching, export, backwards compatibility                */
/* -------------------------------------------------------------------------- */

describe("urgency", () => {
  it("uses only low, medium and high, and never rates everything high", () => {
    expect(computeUrgency([], false).level).toBe("low");
    expect(computeUrgency(["poor_visibility_at_night"], false).level).toBe("medium");
    expect(computeUrgency(["accident_reported"], false).level).toBe("high");
    expect(computeUrgency(["electrical_hazard"], false).level).toBe("high");
    expect(computeUrgency(["poor_visibility_at_night", "electrical_hazard"], false).reasons[0]).toBe("electrical_hazard");
  });
});

describe("authority matching", () => {
  it("matches inflected city names in every script", () => {
    for (const s of ["ಬೆಂಗಳೂರಿನ ರಸ್ತೆ", "ಬೆಂಗಳೂರಲ್ಲಿ", "బెంగళూరులో", "बेंगलुरु में", "Bangalore's roads"]) expect(findCity(s)?.id).toBe("bengaluru");
    expect(findCity("హైదరాబాదులో")?.id).toBe("hyderabad");
    expect(findCity("Reva University")).toBeNull();
  });

  it("detects highway mentions for the jurisdiction caveat", () => {
    expect(mentionsHighway(CASE1)).toBe(true);
    expect(mentionsHighway("NH-44 near Kattigenahalli")).toBe(true);
    expect(mentionsHighway(CASE2)).toBe(false);
  });
});

describe("export", () => {
  it("contains every section, the priority reason and the not-submitted notice", async () => {
    const provider = fakeAI({ is_civic_issue: true, category: "streetlights", subcategory: null, detected_language: "en", confidence: "high" }, async () => ext());
    const d = finalDraft(await collect(runPipeline(req(CASE2), { provider })));
    const text = formatComplaint(d, t, "en");
    for (const heading of ["1. COMPLAINT", "2. REQUESTED ACTION", "3. LOCATION", "4. DURATION AND TIMING", "5. PUBLIC IMPACT", "6. PRIORITY", "7. SUPPORTING EVIDENCE", "8. WHERE TO SUBMIT"]) {
      expect(text).toContain(heading);
    }
    expect(text).toContain("Why: risk after dark.");
    expect(text).toContain("Potential risk — Boloza’s assessment");
    expect(text).toContain("No photos attached.");
    expect(text).toContain("has not submitted this complaint anywhere");
    expect(text).not.toMatch(/\bsubmitted to\b/i);
  });
});

describe("saved complaints from before this change", () => {
  it("still load: new fields default to empty and 'critical' is accepted", () => {
    const old = {
      complaint_id: "6f1f0b8e-2a5b-4c1d-9e7a-1b2c3d4e5f60",
      category: "manholes", subcategory: null, title: "Open manhole", description: "Open manhole on the road.",
      original_transcript: "open manhole on road", input_mode: "text", original_language: "auto", detected_language: "en", translated_text: null,
      location: { text: "MG Road", area: null, city: null, source: "stated", coordinates: null },
      landmark: { value: null, source: null }, duration: { value: null, source: null }, observed_date: { value: null, source: null },
      frequency: { value: null, source: null }, reported_impact: { value: null, source: null },
      hazard_signals: ["open_pit_or_manhole"], urgency: { level: "critical", reasons: ["open_pit_or_manhole"], basis: "rules" },
      evidence_references: [], missing_fields: [], skipped_fields: [], clarification_question: null,
      suggested_department: { id: "gba", name: "GBA", city: "Bengaluru", homepage: "https://gba.karnataka.gov.in/", grievance_url: null, helpline: null, verified_on: "2026-11-28", note: null },
      department_source: "verified_directory", processing_engine: "ai", processing_status: "saved", ready_for_review: true,
      created_at: "2026-11-28T00:00:00Z", updated_at: "2026-11-28T00:00:00Z",
    };
    const parsed = ComplaintSchema.parse(old);
    expect(parsed.requested_action).toBeNull();
    expect(parsed.potential_risk).toBeNull();
    expect(parsed.suggested_department).toMatchObject({ basis: "stated_city", caveat: null });
    expect(formatComplaint(parsed, t, "en")).toContain("Priority: High");
  });
});

/* -------------------------------------------------------------------------- */
/* Voice: zero-crossing rate keeps broadband noise from counting as speech     */
/* -------------------------------------------------------------------------- */

describe("zero-crossing rate in speech detection", () => {
  const sine = (amp: number, hz: number, n = 2048) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / 48000));
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const noise = (amp: number, n = 2048) => Float32Array.from({ length: n }, () => amp * rand());

  it("is low for voiced sound and high for hiss", () => {
    expect(zeroCrossingRate(sine(0.1, 180))).toBeLessThan(0.05);
    expect(zeroCrossingRate(noise(0.1))).toBeGreaterThan(0.4);
  });

  it("does not start 'speech' on loud broadband noise, but does on a voice at the same level", () => {
    const run = (frame: () => Float32Array) => {
      const vad = new VoiceActivityDetector();
      const events: string[] = [];
      for (let tMs = 0; tMs < 3000; tMs += 50) {
        const f = tMs < 400 ? new Float32Array(2048) : frame();
        const e = vad.push(frameRms(f), tMs, zeroCrossingRate(f));
        if (e) events.push(e);
      }
      return events;
    };
    expect(run(() => noise(0.08))).toEqual([]);
    expect(run(() => sine(0.08, 180))).toEqual(["speech_start"]);
  });
});
