import { createServerClient, parseCookieHeader, serializeCookieHeader } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { CoreCtx } from "../../supabase/functions/_shared/notifications.ts";
import { getCoreEnv, supabaseEnv } from "./env.server";

/**
 * Supabase-Client für die aktuelle Anfrage: Publishable Key + Sitzung des
 * Nutzers (Cookie). Alle Abfragen laufen damit durch Row Level Security.
 */
export function createRequestClient(request: Request) {
  const env = supabaseEnv();
  const headers = new Headers();
  const supabase = createServerClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll() {
        return parseCookieHeader(request.headers.get("Cookie") ?? "").map((c) => ({
          name: c.name,
          value: c.value ?? "",
        }));
      },
      setAll(cookies) {
        for (const { name, value, options } of cookies) {
          headers.append("Set-Cookie", serializeCookieHeader(name, value, options));
        }
      },
    },
  });
  return { supabase, headers };
}

let admin: SupabaseClient | null = null;

/**
 * Privilegierter Client (Secret Key) – umgeht RLS. Nur für Hintergrundprozesse
 * und Integrationen verwenden, und immer nur mit IDs, deren Besitz vorher
 * über den Nutzer-Client geprüft wurde.
 */
export function getAdminClient(): SupabaseClient {
  if (!admin) {
    const env = supabaseEnv();
    admin = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return admin;
}

export function coreCtx(): CoreCtx {
  return { admin: getAdminClient(), env: getCoreEnv() };
}
