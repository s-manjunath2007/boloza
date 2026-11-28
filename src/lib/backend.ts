import { storageMode } from "@/lib/config";
import { getStore } from "@/lib/store";
import { SupabaseStore } from "@/lib/store/supabase";
import type { Store } from "@/lib/store/types";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { currentGuest, ensureGuest } from "@/lib/session";

export type Backend =
  | { ok: true; store: Store; owner: string }
  | { ok: false; reason: "no_identity" | "unavailable" | "identity_unavailable" };

/**
 * Resolves who the visitor is and where their data lives — the one place routes ask for both.
 *
 *  - Supabase (NEXT_PUBLIC_SUPABASE_URL + publishable key): the visitor is a Supabase anonymous
 *    user; ownership is enforced by RLS on every query.
 *  - Otherwise (Docker / local): a signed guest cookie plus the Postgres or file store.
 *
 * `create: true` signs the visitor in (anonymously) if needed — only for writes, so merely
 * opening the app never creates an account.
 */
export async function getBackend({ create }: { create: boolean }): Promise<Backend> {
  const mode = storageMode();
  if (mode === "unavailable") return { ok: false, reason: "unavailable" };

  if (mode === "supabase") {
    const db = await createSupabaseServerClient();
    const { data } = await db.auth.getUser();
    let user = data.user;
    if (!user && create) {
      const res = await db.auth.signInAnonymously();
      if (res.error || !res.data.user) {
        // Most commonly: anonymous sign-ins are disabled in the Supabase project.
        console.error(`[backend] anonymous sign-in failed: ${res.error?.code ?? res.error?.status ?? "unknown"}`);
        return { ok: false, reason: "identity_unavailable" };
      }
      user = res.data.user;
    }
    if (!user) return { ok: false, reason: "no_identity" };
    return { ok: true, store: new SupabaseStore(db), owner: user.id };
  }

  const store = getStore();
  if (!store) return { ok: false, reason: "unavailable" };
  const owner = create ? await ensureGuest() : await currentGuest();
  if (!owner) return { ok: false, reason: create ? "identity_unavailable" : "no_identity" };
  return { ok: true, store, owner };
}
