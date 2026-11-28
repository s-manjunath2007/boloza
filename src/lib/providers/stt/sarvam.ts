import { fromBcp47, LANGUAGE_META, type Lang, type LangChoice } from "@/lib/languages";
import { ProviderError, providerFetch } from "@/lib/providers/http";
import { sttAudioType } from "@/lib/audio";

export interface TranscriptionResult {
  transcript: string;
  language: Lang | null;
  /** The speech service's confidence in the detected language (0–1), when it reports one. */
  confidence: number | null;
  provider: string;
}

export interface SpeechToTextProvider {
  readonly name: string;
  transcribe(audio: Blob, filename: string, language: LangChoice): Promise<TranscriptionResult>;
}

export interface SarvamOptions {
  apiKey: string;
  model: string;
  mode: string;
  baseUrl: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

/**
 * Sarvam AI speech-to-text (POST /speech-to-text, multipart). Supports kn-IN, te-IN, hi-IN, en-IN;
 * language_code "unknown" asks Sarvam to detect the language (verified for Kannada, Telugu, Hindi,
 * English and code-mixed Kannada/Telugu/Hindi + English; it returns language_probability too). The REST endpoint is meant for short
 * clips (under ~30 s), which is why the recorder caps recordings at 30 seconds.
 */
export class SarvamSpeechProvider implements SpeechToTextProvider {
  readonly name = "Sarvam AI";
  constructor(private opts: SarvamOptions) {}

  async transcribe(audio: Blob, filename: string, language: LangChoice): Promise<TranscriptionResult> {
    // Sarvam accepts only bare container types: "audio/webm;codecs=opus" (what Chrome records) is
    // rejected with HTTP 400, so the upload is re-labelled with its base type.
    const type = sttAudioType(audio.type) ?? sttAudioType(`audio/${filename.split(".").pop() ?? ""}`);
    if (!type) throw new ProviderError("invalid_input", this.name, `Unsupported audio type: ${audio.type || "(none)"}.`);
    const file = audio.type === type.mime ? audio : new Blob([await audio.arrayBuffer()], { type: type.mime });
    const form = new FormData();
    form.append("file", file, filename);
    form.append("model", this.opts.model);
    form.append("language_code", language === "auto" ? "unknown" : LANGUAGE_META[language].bcp47);
    if (this.opts.model.startsWith("saaras")) form.append("mode", this.opts.mode);

    const res = await providerFetch(
      `${this.opts.baseUrl}/speech-to-text`,
      { method: "POST", headers: { "api-subscription-key": this.opts.apiKey }, body: form },
      { provider: this.name, timeoutMs: this.opts.timeoutMs, fetchImpl: this.opts.fetchImpl },
    );
    let json: { transcript?: unknown; language_code?: unknown; language_probability?: unknown };
    try {
      json = await res.json();
    } catch {
      throw new ProviderError("bad_response", this.name, "Speech service returned an unreadable response.", true);
    }
    if (typeof json.transcript !== "string") {
      throw new ProviderError("bad_response", this.name, "Speech service returned no transcript.", true);
    }
    return {
      transcript: json.transcript.trim(),
      language: fromBcp47(typeof json.language_code === "string" ? json.language_code : null),
      confidence: typeof json.language_probability === "number" && Number.isFinite(json.language_probability) ? json.language_probability : null,
      provider: this.name,
    };
  }
}
