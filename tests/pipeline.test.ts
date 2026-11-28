import { describe, expect, it } from "vitest";
import { runClarification, runPipeline, type PipelineEvent } from "@/lib/pipeline/pipeline";
import { RuleBasedExtractionProvider } from "@/lib/providers/extraction/rules";
import type { ExtractionProvider } from "@/lib/providers/extraction/types";
import { ProviderError } from "@/lib/providers/http";
import { ComplaintSchema, type Complaint, type ProcessRequest } from "@/lib/schema/complaint";

const rules = new RuleBasedExtractionProvider();

async function collect(gen: AsyncGenerator<PipelineEvent>) {
  const events: PipelineEvent[] = [];
  for await (const e of gen) events.push(e);
  return events;
}

const req = (text: string, extra: Partial<ProcessRequest> = {}): ProcessRequest => ({
  text,
  language: "auto",
  input_mode: "text",
  evidence_references: [],
  ...extra,
});

function finalDraft(events: PipelineEvent[]): Complaint {
  const last = events.find((e) => e.type === "clarify" || e.type === "result");
  if (!last || (last.type !== "clarify" && last.type !== "result")) throw new Error("no draft: " + JSON.stringify(events.at(-1)));
  return last.draft;
}

describe("rule-based pipeline across categories and languages", () => {
  const cases: Array<[string, string, string]> = [
    ["kn", "ನಮ್ಮ ರಸ್ತೆಯಲ್ಲಿ ತುಂಬಾ ಗುಂಡಿಗಳಿವೆ. ಮಳೆ ಬಂದಾಗ ನೀರು ನಿಂತುಕೊಳ್ಳುತ್ತದೆ.", "roads"],
    ["te", "మా వీధిలో చెత్త మూడు రోజులుగా తీయలేదు, దుర్వాసన వస్తోంది.", "garbage"],
    ["hi", "हमारी गली की स्ट्रीट लाइट एक हफ्ते से खराब है, रात को बहुत अंधेरा रहता है।", "streetlights"],
    ["en", "There is an open manhole near the bus stop on 5th Main, kids walk past it daily.", "manholes"],
    ["en", "Exposed live wire hanging from the electric pole outside our school.", "electrical"],
    ["hi", "पाइप लाइन में लीक है और पानी बर्बाद हो रहा है।", "water_supply"],
    ["te", "డ్రైనేజీ పొంగి మురుగు నీరు రోడ్డు మీదకు వస్తోంది", "drainage"],
    ["en", "The footpath slabs are broken and pedestrians have to walk on the road.", "footpaths"],
    ["en", "Traffic signal at the junction has not been working since Monday.", "traffic_signals"],
    ["kn", "ಸಾರ್ವಜನಿಕ ಶೌಚಾಲಯ ತುಂಬಾ ಕೊಳಕಾಗಿದೆ", "public_toilets"],
    ["en", "The swings in the park are broken and rusted.", "parks"],
    ["en", "No wheelchair ramp at the post office entrance.", "accessibility"],
  ];

  it.each(cases)("[%s] %s → %s", async (lang, text, expected) => {
    const events = await collect(runPipeline(req(text), { provider: rules }));
    const draft = finalDraft(events);
    expect(ComplaintSchema.safeParse(draft).success).toBe(true);
    expect(draft.category).toBe(expected);
    expect(draft.detected_language).toBe(lang);
    expect(draft.processing_engine).toBe("rules");
    // Rule engine never invents a location.
    expect(draft.location.text).toBeNull();
    expect(draft.clarification_question?.field).toBe("location");
  });

  it("emits stages in order and only marks done after active", async () => {
    const events = await collect(runPipeline(req("Garbage not collected in our street for a week"), { provider: rules }));
    const stages = events.filter((e) => e.type === "stage").map((e) => `${e.stage}:${e.status}`);
    expect(stages.slice(0, 10)).toEqual([
      "understand:active", "understand:done",
      "identify:active", "identify:done",
      "extract:active", "extract:done",
      "check:active", "check:done",
      "prepare:active", "prepare:done",
    ]);
    // Needs clarification → "ready" must NOT be marked done.
    expect(stages).not.toContain("ready:done");
  });

  it("extracts stated duration and urgency signals", async () => {
    const draft = finalDraft(await collect(runPipeline(req("हमारी गली की स्ट्रीट लाइट एक हफ्ते से खराब है, रात को बहुत अंधेरा रहता है।"), { provider: rules })));
    expect(draft.urgency.reasons).toContain("poor_visibility_at_night");
    const d2 = finalDraft(await collect(runPipeline(req("Garbage has not been collected for 3 weeks, mosquitoes everywhere"), { provider: rules })));
    expect(d2.duration).toEqual({ value: "3 weeks", source: "stated" });
    expect(d2.urgency.reasons).toEqual(expect.arrayContaining(["health_risk", "long_duration"]));
  });

  it("rates electrical hazards as high and explains why", async () => {
    const draft = finalDraft(await collect(runPipeline(req("Exposed live wire hanging from the electric pole outside our school."), { provider: rules })));
    expect(draft.urgency.level).toBe("high");
    expect(draft.urgency.reasons[0]).toBe("electrical_hazard");
  });

  it("uses an attached GPS location and then asks for a landmark once", async () => {
    const events = await collect(
      runPipeline(
        req("Huge potholes on this road, two bikes slipped yesterday", {
          location: { text: null, area: null, city: null, source: "gps", coordinates: { lat: 12.97, lng: 77.59, accuracy_m: 20 } },
        }),
        { provider: rules },
      ),
    );
    const draft = finalDraft(events);
    expect(draft.location.source).toBe("gps");
    expect(draft.clarification_question).toMatchObject({ field: "landmark", required: false });

    const after = finalDraft(await collect(runClarification({ draft, field: "landmark", answer: null, skip: true }, { provider: rules })));
    expect(after.ready_for_review).toBe(true);
    expect(after.skipped_fields).toContain("landmark");
    expect(after.clarification_question).toBeNull();
  });

  it("asks for category when nothing matches, then extracts after the answer", async () => {
    const draft = finalDraft(await collect(runPipeline(req("Something is wrong near the temple on 3rd cross, please fix it soon"), { provider: rules })));
    expect(draft.category).toBeNull();
    expect(draft.clarification_question?.field).toBe("category");
    const next = finalDraft(await collect(runClarification({ draft, field: "category", answer: "other", skip: false }, { provider: rules })));
    expect(next.category).toBe("other");
    expect(next.landmark.value).toMatch(/near the temple/);
    expect(next.clarification_question?.field).toBe("location");
  });

  it("stores clarification answers verbatim and does not re-ask answered fields", async () => {
    const draft = finalDraft(await collect(runPipeline(req("ರಸ್ತೆಯಲ್ಲಿ ದೊಡ್ಡ ಗುಂಡಿ ಇದೆ"), { provider: rules })));
    expect(draft.clarification_question?.question).toBe("ಇದು ಯಾವ ಪ್ರದೇಶ ಅಥವಾ ರಸ್ತೆಯಲ್ಲಿದೆ?");
    const a1 = finalDraft(await collect(runClarification({ draft, field: "location", answer: "ಜಯನಗರ 4ನೇ ಬ್ಲಾಕ್", skip: false }, { provider: rules })));
    expect(a1.location).toMatchObject({ text: "ಜಯನಗರ 4ನೇ ಬ್ಲಾಕ್", source: "answered" });
    // A named place already locates the problem, so the next (optional) question is the duration, not a landmark.
    expect(a1.clarification_question?.field).toBe("duration");
    const a2 = finalDraft(await collect(runClarification({ draft: a1, field: "duration", answer: "ಎರಡು ವಾರಗಳಿಂದ", skip: false }, { provider: rules })));
    expect(a2.duration).toEqual({ value: "ಎರಡು ವಾರಗಳಿಂದ", source: "answered" });
    expect(a2.clarification_question).toBeNull();
    expect(a2.ready_for_review).toBe(true);
  });

  it("asks for the unit when a duration answer is only a number, and never guesses it", async () => {
    const first = finalDraft(await collect(runPipeline(req("Big pothole on the road", { language: "en" }), { provider: rules })));
    const draft = finalDraft(await collect(runClarification({ draft: first, field: "location", answer: "MG Road, Bengaluru", skip: false }, { provider: rules })));
    expect(draft.clarification_question?.field).toBe("duration");
    const bare = finalDraft(await collect(runClarification({ draft, field: "duration", answer: "6", skip: false }, { provider: rules })));
    expect(bare.duration.value).toBeNull();
    expect(bare.clarification_question).toMatchObject({ field: "duration", question: "You said “6”. Is that 6 days, weeks, months or years?" });
    const withUnit = finalDraft(await collect(runClarification({ draft: bare, field: "duration", answer: "6 days", skip: false }, { provider: rules })));
    expect(withUnit.duration).toEqual({ value: "6 days", source: "answered" });
    expect(withUnit.clarification_question).toBeNull();
  });

  it("respects a manually selected language for questions", async () => {
    const draft = finalDraft(await collect(runPipeline(req("pothole on the main road", { language: "te" }), { provider: rules })));
    expect(draft.clarification_question?.question).toBe("ఇది ఏ ప్రాంతం లేదా వీధిలో ఉంది?");
  });

  it("suggests a verified department only when the city is known", async () => {
    const draft = finalDraft(await collect(runPipeline(req("Water pipeline leak, water is wasted every day"), { provider: rules })));
    expect(draft.department_source).toBe("unavailable");
    const answered = finalDraft(await collect(runClarification({ draft, field: "location", answer: "Ameerpet, Hyderabad", skip: false }, { provider: rules })));
    expect(answered.suggested_department?.id).toBe("hmwssb");
    expect(answered.department_source).toBe("verified_directory");
  });
});

describe("department lookup from stated city", () => {
  it("uses a city the citizen named in their description", async () => {
    const draft = finalDraft(await collect(runPipeline(req("హైదరాబాద్ లో డ్రైనేజీ పొంగి మురుగు నీరు రోడ్డు మీదకు వస్తోంది"), { provider: rules })));
    expect(draft.suggested_department?.id).toBe("hmwssb");
  });
});

describe("AI provider path (mocked provider)", () => {
  const fakeAI = (over: Partial<ExtractionProvider> = {}): ExtractionProvider => ({
    name: "Fake AI",
    engine: "ai",
    classify: async () => ({ is_civic_issue: true, category: "roads", subcategory: "pothole", detected_language: "kn", confidence: "high" }),
    extract: async () => ({
      title: "ರಸ್ತೆಯಲ್ಲಿ ಗುಂಡಿಗಳು",
      description: "ರಸ್ತೆಯಲ್ಲಿ ಅನೇಕ ಗುಂಡಿಗಳಿವೆ. ಮಳೆ ಬಂದಾಗ ನೀರು ನಿಲ್ಲುತ್ತದೆ.",
      translated_text: "Our road has many potholes. Water stagnates when it rains.",
      location_text: "MG Road, Bengaluru", // NOT in the source → must be dropped
      area: null,
      city: null,
      landmark: null,
      duration: null,
      observed_date: null,
      frequency: null,
      reported_impact: null,
      requested_action: "ದಯವಿಟ್ಟು ಗುಂಡಿಗಳನ್ನು ಪರಿಶೀಲಿಸಿ ದುರಸ್ತಿ ಮಾಡಿ.",
      potential_risk: null,
      hazard_signals: ["flooding"],
    }),
    ...over,
  });

  it("drops a hallucinated location that the citizen never said", async () => {
    const draft = finalDraft(await collect(runPipeline(req("ನಮ್ಮ ರಸ್ತೆಯಲ್ಲಿ ತುಂಬಾ ಗುಂಡಿಗಳಿವೆ. ಮಳೆ ಬಂದಾಗ ನೀರು ನಿಂತುಕೊಳ್ಳುತ್ತದೆ."), { provider: fakeAI() })));
    expect(draft.location.text).toBeNull();
    expect(draft.subcategory).toBe("pothole");
    expect(draft.translated_text).toMatch(/potholes/);
    expect(draft.urgency.level).toBe("high");
    expect(draft.clarification_question?.field).toBe("location");
  });

  it("keeps a grounded location", async () => {
    const provider = fakeAI({
      extract: async () => ({
        title: "Potholes", description: "Potholes on road.", translated_text: null, location_text: "Indiranagar 100 Feet Road",
        area: "Indiranagar", city: null, landmark: null, duration: null, observed_date: null, frequency: null, reported_impact: null, requested_action: null, potential_risk: null, hazard_signals: [],
      }),
    });
    const draft = finalDraft(await collect(runPipeline(req("Potholes all over Indiranagar 100 Feet Road", { language: "en" }), { provider })));
    expect(draft.location).toMatchObject({ text: "Indiranagar 100 Feet Road", source: "stated" });
  });

  it("reports provider failures with the failing stage and offers the rule-based engine", async () => {
    const provider = fakeAI({ classify: async () => { throw new ProviderError("timeout", "Fake AI", "slow", true); } });
    const events = await collect(runPipeline(req("pothole on main road"), { provider }));
    const err = events.at(-1)!;
    expect(err).toMatchObject({ type: "error", stage: "identify", code: "provider_timeout", retryable: true, canUseRules: true });
    expect(events.some((e) => e.type === "stage" && e.stage === "identify" && e.status === "done")).toBe(false);
  });

  it("stops on non-civic input", async () => {
    const provider = fakeAI({ classify: async () => ({ is_civic_issue: false, category: "unknown", subcategory: null, detected_language: "en", confidence: "high" }) });
    const events = await collect(runPipeline(req("hello how are you doing today"), { provider }));
    expect(events.at(-1)).toMatchObject({ type: "error", code: "not_civic_issue" });
  });
});
