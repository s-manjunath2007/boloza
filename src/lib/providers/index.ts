import { config } from "@/lib/config";
import { GroqExtractionProvider } from "./extraction/groq";
import { RuleBasedExtractionProvider } from "./extraction/rules";
import type { ExtractionProvider } from "./extraction/types";
import { SarvamSpeechProvider, type SpeechToTextProvider } from "./stt/sarvam";

/** Provider registry. Swap implementations here without touching routes or the pipeline. */
export function getExtractionProvider(engine?: "ai" | "rules"): ExtractionProvider {
  if (engine !== "rules" && config.groq.apiKey) {
    return new GroqExtractionProvider({
      apiKey: config.groq.apiKey,
      model: config.groq.model,
      fallbackModels: config.groq.fallbackModels,
      extractModel: config.groq.extractModel,
      baseUrl: config.groq.baseUrl,
      timeoutMs: config.groq.timeoutMs,
    });
  }
  return new RuleBasedExtractionProvider();
}

export function getSpeechProvider(): SpeechToTextProvider | null {
  if (!config.sarvam.apiKey) return null;
  return new SarvamSpeechProvider({
    apiKey: config.sarvam.apiKey,
    model: config.sarvam.model,
    mode: config.sarvam.mode,
    baseUrl: config.sarvam.baseUrl,
    timeoutMs: config.sarvam.timeoutMs,
  });
}
