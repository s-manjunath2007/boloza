import type { PipelineEvent } from "@/lib/pipeline/stages";

export type StreamFailure = { kind: "http"; status: number; code: string } | { kind: "network" };

/** Posts JSON and yields NDJSON pipeline events as they arrive from the server. */
export async function* streamEvents(url: string, body: unknown, signal?: AbortSignal): AsyncGenerator<PipelineEvent> {
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  } catch (err) {
    if ((err as Error).name === "AbortError") return;
    throw { kind: "network" } satisfies StreamFailure;
  }
  if (!res.ok || !res.body) {
    const json = await res.json().catch(() => null);
    throw { kind: "http", status: res.status, code: json?.error?.code ?? "internal" } satisfies StreamFailure;
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) yield JSON.parse(line) as PipelineEvent;
      }
    }
  } catch (err) {
    if ((err as Error).name === "AbortError") return;
    throw { kind: "network" } satisfies StreamFailure;
  }
}
