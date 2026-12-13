// Ziel der Links aus Bestätigungs- und Passwort-E-Mails.
// Unterstützt PKCE (?code=…) und token_hash (?token_hash=…&type=…).
import type { EmailOtpType } from "@supabase/supabase-js";
import { redirect } from "react-router";

import type { Route } from "./+types/confirm";
import { getSupabase, safeNext } from "~/lib/auth.server";

export async function loader({ request, context }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const next = safeNext(url.searchParams.get("next"));
  const supabase = getSupabase(context);

  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return redirect(next);
  } else if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    if (!error) return redirect(type === "recovery" ? "/passwort-neu" : next);
  }
  return redirect(next === "/passwort-neu" ? "/passwort-neu" : "/login?hinweis=link");
}
