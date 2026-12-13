import type { SupabaseClient } from "@supabase/supabase-js";
import { redirect, type MiddlewareFunction, type RouterContextProvider } from "react-router";

import { supabaseContext, userContext, type SessionUser } from "./context";
import { createRequestClient } from "./supabase.server";

/** Root-Middleware: Supabase-Client pro Anfrage, Sitzungs-Cookies an die Antwort hängen. */
export const supabaseMiddleware: MiddlewareFunction<Response> = async ({ request, context }, next) => {
  const { supabase, headers } = createRequestClient(request);
  context.set(supabaseContext, supabase);
  const response = await next();
  for (const cookie of headers.getSetCookie()) response.headers.append("Set-Cookie", cookie);
  if (headers.getSetCookie().length) response.headers.set("Cache-Control", "private, no-store");
  return response;
};

/** Middleware für geschützte Bereiche. */
export const requireAuthMiddleware: MiddlewareFunction<Response> = async ({ request, context }, next) => {
  const supabase = context.get(supabaseContext)!;
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) {
    const url = new URL(request.url);
    const target = url.pathname + url.search;
    throw redirect(target && target !== "/" ? `/login?next=${encodeURIComponent(target)}` : "/login");
  }
  context.set(userContext, { id: claims.sub, email: (claims.email as string) ?? null });
  return next();
};

export function getSupabase(context: Readonly<RouterContextProvider>): SupabaseClient {
  const s = context.get(supabaseContext);
  if (!s) throw new Error("Supabase-Client fehlt (Middleware nicht aktiv).");
  return s;
}

export function getUser(context: Readonly<RouterContextProvider>): SessionUser {
  const u = context.get(userContext);
  if (!u) throw redirect("/login");
  return u;
}

export function ctx(context: Readonly<RouterContextProvider>) {
  return { supabase: getSupabase(context), user: getUser(context) };
}

/** Sichere Weiterleitung nur innerhalb der App. */
export function safeNext(value: FormDataEntryValue | string | null | undefined, fallback = "/"): string {
  const v = typeof value === "string" ? value : "";
  return v.startsWith("/") && !v.startsWith("//") && !v.startsWith("/\\") ? v : fallback;
}
