import { describe, expect, it, vi } from "vitest";
import { GroqExtractionProvider } from "@/lib/providers/extraction/groq";
import { SarvamSpeechProvider } from "@/lib/providers/stt/sarvam";
import { ProviderError } from "@/lib/providers/http";
import { getCategory } from "@/lib/taxonomy/categories";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
const chat = (content: unknown) => json({ choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }] });

const groq = (fetchImpl: typeof fetch, model = "openai/gpt-oss-20b") =>
  new GroqExtractionProvider({ apiKey: "test", model, baseUrl: "https://groq.test/v1", timeoutMs: 200, fetchImpl });

describe("Groq adapter", () => {
  it("sends strict JSON schema for gpt-oss models and validates output", async () => {
    const f = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      chat({ is_civic_issue: true, category: "garbage", subcategory: "uncollected", detected_language: "te", confidence: "high" }),
    );
    const out = await groq(f as unknown as typeof fetch).classify({ text: "చెత్త", languageHint: "te" });
    expect(out.category).toBe("garbage");
    const body = JSON.parse(String(f.mock.calls[0][1]!.body));
    expect(body.response_format.type).toBe("json_schema");
    expect(body.response_format.json_schema.strict).toBe(true);
  });

  it("falls back to json_object mode for other models", async () => {
    const f = vi.fn(async (_u: string | URL | Request, _i?: RequestInit) =>
      chat({ is_civic_issue: true, category: "roads", subcategory: null, detected_language: "unknown", confidence: "low" }),
    );
    const out = await groq(f as unknown as typeof fetch, "llama-3.3-70b-versatile").classify({ text: "x", languageHint: null });
    expect(out.detected_language).toBeNull();
    expect(JSON.parse(String(f.mock.calls[0][1]!.body)).response_format).toEqual({ type: "json_object" });
  });

  it("retries once on malformed output, then fails with bad_response", async () => {
    const f = vi.fn(async () => chat("not json at all"));
    await expect(groq(f as unknown as typeof fetch).classify({ text: "x", languageHint: null })).rejects.toMatchObject({ code: "bad_response" });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("rejects output that violates the schema (invented category)", async () => {
    const f = vi.fn(async () => chat({ is_civic_issue: true, category: "aliens", subcategory: null, detected_language: "en", confidence: "high" }));
    await expect(groq(f as unknown as typeof fetch).classify({ text: "x", languageHint: null })).rejects.toBeInstanceOf(ProviderError);
  });

  it("normalises empty strings to null in extraction", async () => {
    const f = vi.fn(async () =>
      chat({ title: "Potholes", description: "Road has potholes.", translated_text: "", location_text: "  ", area: null, city: null, landmark: null, duration: "2 weeks", observed_date: null, frequency: null, reported_impact: null, hazard_signals: [] }),
    );
    const out = await groq(f as unknown as typeof fetch).extract({ text: "x", category: getCategory("roads")!, subcategory: null, outputLanguage: "en" });
    expect(out.location_text).toBeNull();
    expect(out.translated_text).toBeNull();
    expect(out.duration).toBe("2 weeks");
  });

  it("maps 429 to rate_limited without long waits", async () => {
    const f = vi.fn(async () => json({ error: "slow down" }, 429, { "retry-after": "30" }));
    await expect(groq(f as unknown as typeof fetch).classify({ text: "x", languageHint: null })).rejects.toMatchObject({ code: "rate_limited", retryAfterSec: 30 });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("falls back to the next model when one is rate limited, with low reasoning effort for gpt-oss", async () => {
    const models: string[] = [];
    const f = vi.fn(async (_u: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init!.body));
      models.push(body.model);
      if (body.model === "openai/gpt-oss-20b") {
        expect(body.reasoning_effort).toBe("low");
        return json({}, 429, { "retry-after": "40" });
      }
      return chat({ is_civic_issue: true, category: "parks", subcategory: null, detected_language: "en", confidence: "high" });
    });
    const p = new GroqExtractionProvider({ apiKey: "t", model: "openai/gpt-oss-20b", fallbackModels: ["openai/gpt-oss-120b"], baseUrl: "https://groq.test/v1", timeoutMs: 200, fetchImpl: f as unknown as typeof fetch });
    expect((await p.classify({ text: "x", languageHint: null })).category).toBe("parks");
    expect(models).toEqual(["openai/gpt-oss-20b", "openai/gpt-oss-120b"]);
  });

  it("does not fall back on auth errors", async () => {
    const f = vi.fn(async () => json({}, 401));
    const p = new GroqExtractionProvider({ apiKey: "t", model: "openai/gpt-oss-20b", fallbackModels: ["openai/gpt-oss-120b"], baseUrl: "https://groq.test/v1", timeoutMs: 200, fetchImpl: f as unknown as typeof fetch });
    await expect(p.classify({ text: "x", languageHint: null })).rejects.toMatchObject({ code: "auth" });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("maps 401 to auth and does not retry", async () => {
    const f = vi.fn(async () => json({}, 401));
    await expect(groq(f as unknown as typeof fetch).classify({ text: "x", languageHint: null })).rejects.toMatchObject({ code: "auth" });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("times out and retries once", async () => {
    const f = vi.fn((_u: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_res, rej) => init?.signal?.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" })))),
    );
    await expect(groq(f as unknown as typeof fetch).classify({ text: "x", languageHint: null })).rejects.toMatchObject({ code: "timeout" });
    expect(f).toHaveBeenCalledTimes(2);
  });
});

describe("Sarvam adapter", () => {
  const sarvam = (fetchImpl: typeof fetch) =>
    new SarvamSpeechProvider({ apiKey: "k", model: "saaras:v4", mode: "transcribe", baseUrl: "https://sarvam.test", timeoutMs: 500, fetchImpl });

  it("sends language_code=unknown for auto and maps the detected language", async () => {
    const f = vi.fn(async (_u: string | URL | Request, _i?: RequestInit) => json({ request_id: "r", transcript: " ನಮಸ್ಕಾರ ", language_code: "kn-IN" }));
    const out = await sarvam(f as unknown as typeof fetch).transcribe(new Blob([new Uint8Array(10)], { type: "audio/webm" }), "a.webm", "auto");
    expect(out).toEqual({ transcript: "ನಮಸ್ಕಾರ", language: "kn", confidence: null, provider: "Sarvam AI" });
    const init = f.mock.calls[0][1]!;
    expect((init.headers as Record<string, string>)["api-subscription-key"]).toBe("k");
    const form = init.body as FormData;
    expect(form.get("language_code")).toBe("unknown");
    expect(form.get("model")).toBe("saaras:v4");
  });

  it("uses BCP-47 codes for selected languages", async () => {
    const f = vi.fn(async (_u: string | URL | Request, _i?: RequestInit) => json({ transcript: "नमस्ते", language_code: "hi-IN" }));
    await sarvam(f as unknown as typeof fetch).transcribe(new Blob([new Uint8Array(10)]), "a.webm", "hi");
    expect((f.mock.calls[0][1]!.body as FormData).get("language_code")).toBe("hi-IN");
  });

  it("rejects responses without a transcript", async () => {
    const f = vi.fn(async () => json({ language_code: "hi-IN" }));
    await expect(sarvam(f as unknown as typeof fetch).transcribe(new Blob([new Uint8Array(4)]), "a.webm", "hi")).rejects.toMatchObject({ code: "bad_response" });
  });
});
