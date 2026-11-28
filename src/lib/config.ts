/** Server-side configuration (imported only by route handlers and server modules). Nothing here is ever sent to the browser except the booleans in publicStatus(). */
export const config = {
  groq: {
    apiKey: process.env.GROQ_API_KEY?.trim() || null,
    model: process.env.GROQ_MODEL?.trim() || "openai/gpt-oss-20b",
    fallbackModels: (process.env.GROQ_FALLBACK_MODELS ?? "openai/gpt-oss-120b,qwen/qwen3.8-27b")
      .split(",")
      .map((m) => m.trim())
      .filter(Boolean),
    /** Model that writes the complaint text (stronger than the classifier). */
    extractModel: process.env.GROQ_EXTRACT_MODEL?.trim() || "openai/gpt-oss-120b",
    baseUrl: process.env.GROQ_BASE_URL?.trim() || "https://api.groq.com/openai/v1",
    timeoutMs: Number(process.env.GROQ_TIMEOUT_MS) || 20000,
  },
  sarvam: {
    apiKey: process.env.SARVAM_API_KEY?.trim() || null,
    model: process.env.SARVAM_STT_MODEL?.trim() || "saaras:v4",
    mode: process.env.SARVAM_STT_MODE?.trim() || "transcribe",
    baseUrl: process.env.SARVAM_BASE_URL?.trim() || "https://api.sarvam.ai",
    timeoutMs: Number(process.env.SARVAM_TIMEOUT_MS) || 30000,
  },
  databaseUrl: process.env.DATABASE_URL?.trim() || null,
  dataDir: process.env.DATA_DIR?.trim() || "./data",
  sessionSecret: process.env.SESSION_SECRET?.trim() || null,
  /** Requests per minute per visitor for the expensive endpoints. */
  rateLimitPerMinute: Number(process.env.RATE_LIMIT_PER_MINUTE) || 12,
};

/** True on serverless platforms, where the local filesystem is read-only and not shared. */
export const isServerless = () => Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

export function storageMode(): "supabase" | "postgres" | "file" | "unavailable" {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() && (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim())) return "supabase";
  if (config.databaseUrl) return "postgres";
  return isServerless() ? "unavailable" : "file";
}

export interface PublicStatus {
  ai: boolean;
  speech: boolean;
  storage: "supabase" | "postgres" | "file" | "unavailable";
  demo: boolean;
}

export function publicStatus(): PublicStatus {
  return {
    ai: Boolean(config.groq.apiKey),
    speech: Boolean(config.sarvam.apiKey),
    storage: storageMode(),
    demo: !config.groq.apiKey,
  };
}
