/** Shared HTTP plumbing for provider adapters: timeouts, one retry, normalised errors, no sensitive logging. */

export type ProviderErrorCode =
  | "not_configured"
  | "timeout"
  | "rate_limited"
  | "auth"
  | "invalid_input"
  | "bad_response"
  | "unavailable";

export class ProviderError extends Error {
  constructor(
    public code: ProviderErrorCode,
    public provider: string,
    message: string,
    public retryable = false,
    public retryAfterSec: number | null = null,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export interface FetchOptions {
  provider: string;
  timeoutMs: number;
  retries?: number;
  fetchImpl?: typeof fetch;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function providerFetch(url: string, init: RequestInit, opts: FetchOptions): Promise<Response> {
  const f = opts.fetchImpl ?? fetch;
  const retries = opts.retries ?? 1;
  let lastError: ProviderError | null = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
    try {
      const res = await f(url, { ...init, signal: controller.signal });
      clearTimeout(timer);
      if (res.ok) return res;

      const retryAfter = Number(res.headers.get("retry-after")) || null;
      if (res.status === 401 || res.status === 403) {
        throw new ProviderError("auth", opts.provider, `${opts.provider} rejected the API key (HTTP ${res.status}).`);
      }
      if (res.status === 429) {
        lastError = new ProviderError("rate_limited", opts.provider, `${opts.provider} rate limit reached.`, true, retryAfter);
        // Only wait if the provider asks for a short pause; otherwise fail fast and let the user retry.
        if (attempt < retries && retryAfter !== null && retryAfter <= 3) {
          await sleep(retryAfter * 1000);
          continue;
        }
        throw lastError;
      }
      if (res.status === 400 || res.status === 413 || res.status === 422) {
        // Keep the service's own explanation (e.g. "Invalid file type") for server logs; it never contains the key.
        const detail = await res.text().then((t) => t.replace(/\s+/g, " ").slice(0, 240)).catch(() => "");
        throw new ProviderError("invalid_input", opts.provider, `${opts.provider} could not accept the request (HTTP ${res.status})${detail ? `: ${detail}` : ""}.`);
      }
      lastError = new ProviderError("unavailable", opts.provider, `${opts.provider} is unavailable (HTTP ${res.status}).`, true);
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof ProviderError) {
        if (!err.retryable || err.code === "rate_limited") throw err;
        lastError = err;
      } else if ((err as Error)?.name === "AbortError") {
        lastError = new ProviderError("timeout", opts.provider, `${opts.provider} did not respond in time.`, true);
      } else {
        lastError = new ProviderError("unavailable", opts.provider, `Could not reach ${opts.provider}.`, true);
      }
    }
    if (attempt < retries) await sleep(400 * (attempt + 1));
  }
  throw lastError ?? new ProviderError("unavailable", opts.provider, `${opts.provider} failed.`, true);
}
