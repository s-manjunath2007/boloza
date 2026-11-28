import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

export const supabaseUrl = () => process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || null;
export const supabaseKey = () =>
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || null;
export const supabaseConfigured = () => Boolean(supabaseUrl() && supabaseKey());

/**
 * Server-side Supabase client bound to the visitor's own session (official @supabase/ssr pattern).
 *
 * Boloza only talks to Supabase from server route handlers, so the session cookies are httpOnly:
 * page scripts can't read the access token. Every query runs as the visitor, so Row Level
 * Security decides what they can see — the server never uses a secret/service-role key.
 */
export async function createSupabaseServerClient(): Promise<SupabaseClient> {
  const jar = await cookies();
  return createServerClient(supabaseUrl()!, supabaseKey()!, {
    cookieOptions: {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production" && process.env.INSECURE_COOKIES !== "1",
      path: "/",
    },
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (toSet) => {
        try {
          for (const { name, value, options } of toSet) jar.set(name, value, options);
        } catch {
          // Called from a Server Component render, where cookies are read-only. Route handlers
          // (the only place Boloza writes sessions) can always set them.
        }
      },
    },
  });
}
