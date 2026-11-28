import path from "node:path";
import { config, storageMode } from "@/lib/config";
import { FileStore } from "./file";
import { PostgresStore } from "./postgres";
import type { Store } from "./types";

const globalForStore = globalThis as unknown as { __bolozaStore?: Store };

/**
 * Returns the configured server-side store, or null when no persistent storage is available.
 * On serverless platforms (Vercel) the filesystem is read-only and per-instance, so the file
 * store is never used there.
 */
export function getStore(): Store | null {
  const mode = storageMode();
  if (mode !== "postgres" && mode !== "file") return null;
  if (!globalForStore.__bolozaStore) {
    globalForStore.__bolozaStore =
      mode === "postgres" ? new PostgresStore(config.databaseUrl!) : new FileStore(path.resolve(config.dataDir));
  }
  return globalForStore.__bolozaStore;
}
