/**
 * Live provider checks against the real Groq and Sarvam APIs.
 * Skipped unless LIVE=1. Reads keys from .env.local; never prints them.
 *   LIVE=1 npx vitest run tests/live.test.ts
 */
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { GroqExtractionProvider } from "@/lib/providers/extraction/groq";
import { SarvamSpeechProvider } from "@/lib/providers/stt/sarvam";
import { runPipeline, type PipelineEvent } from "@/lib/pipeline/pipeline";
import { ComplaintSchema } from "@/lib/schema/complaint";

const env: Record<string, string> = {};
if (existsSync(".env.local")) {
  for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const i = line.indexOf("=");
    if (i > 0 && !line.startsWith("#")) env[line.slice(0, i)] = line.slice(i + 1);
  }
}
const live = process.env.LIVE === "1";
const groqKey = env.GROQ_API_KEY;
const sarvamKey = env.SARVAM_API_KEY;

const groq = () =>
  new GroqExtractionProvider({ apiKey: groqKey!, model: env.GROQ_MODEL || "openai/gpt-oss-20b", fallbackModels: ["openai/gpt-oss-120b", "qwen/qwen3.8-27b"], baseUrl: "https://api.groq.com/openai/v1", timeoutMs: 30000 });

async function collect(gen: AsyncGenerator<PipelineEvent>) {
  const out: PipelineEvent[] = [];
  for await (const e of gen) out.push(e);
  return out;
}

describe.runIf(live && groqKey)("Groq (live)", () => {
  const cases: Array<[string, string, string]> = [
    ["kn", "ನಮ್ಮ ರಸ್ತೆಯಲ್ಲಿ ತುಂಬಾ ಗುಂಡಿಗಳಿವೆ. ಮಳೆ ಬಂದಾಗ ನೀರು ನಿಂತುಕೊಳ್ಳುತ್ತದೆ.", "roads"],
    ["te", "అమీర్‌పేట్ మెట్రో స్టేషన్ దగ్గర మ్యాన్‌హోల్ మూత లేదు, రాత్రి చాలా ప్రమాదకరం.", "manholes"],
    ["hi", "हमारी गली में दो हफ्ते से कचरा नहीं उठाया गया, बदबू और मच्छर बहुत हैं।", "garbage"],
    ["en", "Exposed live wire hanging from the electric pole near Kukatpally bus stop, Hyderabad. Children pass daily.", "electrical"],
    ["hi", "Sector 15 ki street light ek hafte se kharab hai, raat ko bahut andhera rehta hai", "streetlights"],
  ];
  it.each(cases)("[%s] %s → %s", async (_lang, text, expected) => {
    const provider = groq();
    const events = await collect(runPipeline({ text, language: "auto", input_mode: "text", evidence_references: [] }, { provider }));
    const err = events.find((e) => e.type === "error");
    expect(err, JSON.stringify(err)).toBeUndefined();
    const last = events.find((e) => e.type === "result" || e.type === "clarify")!;
    if (last.type !== "result" && last.type !== "clarify") throw new Error("no draft");
    const d = last.draft;
    expect(ComplaintSchema.safeParse(d).success).toBe(true);
    expect(d.processing_engine).toBe("ai");
    expect(d.category).toBe(expected);
    // Grounding: any kept location must appear in the citizen's words.
    if (d.location.text) expect(text.toLowerCase()).toContain(d.location.text.toLowerCase().split(/[ ,]/)[0]);
    console.log(`[groq ${_lang}]`, d.category, "|", d.title, "| loc:", d.location.text, "| landmark:", d.landmark.value, "| urgency:", d.urgency.level, "| q:", d.clarification_question?.field ?? "-", "| last call:", provider.lastUsage);
  }, 60000);
});

async function sarvamTts(text: string, lang: string): Promise<Blob | null> {
  for (const model of ["bulbul:v2", "bulbul:v3"]) {
    const res = await fetch("https://api.sarvam.ai/text-to-speech", {
      method: "POST",
      headers: { "api-subscription-key": sarvamKey!, "Content-Type": "application/json" },
      body: JSON.stringify({ text, target_language_code: lang, model }),
    });
    if (!res.ok) {
      console.log(`[sarvam tts] ${model} → HTTP ${res.status}`);
      continue;
    }
    const json = (await res.json()) as { audios?: string[] };
    if (json.audios?.[0]) return new Blob([Buffer.from(json.audios[0], "base64")], { type: "audio/wav" });
  }
  return null;
}

describe.runIf(live && sarvamKey)("Sarvam (live)", () => {
  const sarvam = () =>
    new SarvamSpeechProvider({ apiKey: sarvamKey!, model: env.SARVAM_STT_MODEL || "saaras:v4", mode: env.SARVAM_STT_MODE || "transcribe", baseUrl: "https://api.sarvam.ai", timeoutMs: 30000 });

  it.each([
    ["kn-IN", "kn", "ನಮ್ಮ ರಸ್ತೆಯಲ್ಲಿ ತುಂಬಾ ಗುಂಡಿಗಳಿವೆ"],
    ["hi-IN", "hi", "हमारी गली की स्ट्रीट लाइट खराब है"],
  ])("transcribes real %s speech with auto-detect", async (bcp, lang, text) => {
    const audio = await sarvamTts(text, bcp);
    expect(audio, "Sarvam TTS could not create a test clip").not.toBeNull();
    const out = await sarvam().transcribe(audio!, "clip.wav", "auto");
    console.log(`[sarvam ${bcp}] detected=${out.language} transcript="${out.transcript}"`);
    expect(out.transcript.length).toBeGreaterThan(5);
    expect(out.language).toBe(lang);
  }, 60000);
});
