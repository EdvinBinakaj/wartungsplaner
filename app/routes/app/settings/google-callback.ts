// Rücksprung von Google nach der Freigabe: State prüfen, Code tauschen,
// Tokens ausschließlich in integration_secrets (nur service_role) speichern.
import type { Route } from "./+types/google-callback";
import { audit } from "~/lib/appointments.server";
import { ctx } from "~/lib/auth.server";
import { getCoreEnv } from "~/lib/env.server";
import { redirectWithFlash } from "~/lib/flash.server";
import { verifyOAuthState } from "~/lib/oauth.server";
import { coreCtx } from "~/lib/supabase.server";
import { exchangeCode } from "../../../../supabase/functions/_shared/google.ts";

const BACK = "/einstellungen/integrationen";

export async function loader({ request, context }: Route.LoaderArgs) {
  const { user } = ctx(context);
  const url = new URL(request.url);
  const { ok, clear } = await verifyOAuthState(request, url.searchParams.get("state"));
  const headers = { "Set-Cookie": clear };
  if (url.searchParams.get("error")) {
    return redirectWithFlash(request, BACK, { type: "error", message: "Google-Verbindung wurde abgebrochen." }, { headers });
  }
  if (!ok) return redirectWithFlash(request, BACK, { type: "error", message: "Ungültige oder abgelaufene Anfrage. Bitte erneut verbinden." }, { headers });
  const code = url.searchParams.get("code");
  if (!code) return redirectWithFlash(request, BACK, { type: "error", message: "Kein Autorisierungscode erhalten." }, { headers });

  try {
    const { tokens, email } = await exchangeCode(getCoreEnv(), code);
    const { admin } = coreCtx();
    const { data: existing } = await admin.from("integrations").select("id").eq("user_id", user.id).eq("provider", "google_calendar").maybeSingle();
    const fields = {
      is_connected: true,
      is_active: true,
      external_account_id: email,
      external_account_name: email,
      settings: { calendar_id: "primary" }, // sync_token zurücksetzen → vollständiger Abgleich
      last_error: null,
    };
    const { data: integ, error } = existing
      ? await admin.from("integrations").update(fields).eq("id", existing.id).select("id").single()
      : await admin.from("integrations").insert({ user_id: user.id, provider: "google_calendar", ...fields }).select("id").single();
    if (error || !integ) throw new Error(error?.message ?? "Speichern fehlgeschlagen");
    const { error: secretError } = await admin
      .from("integration_secrets")
      .upsert({ integration_id: integ.id, user_id: user.id, secrets: tokens, updated_at: new Date().toISOString() }, { onConflict: "integration_id" });
    if (secretError) throw new Error(secretError.message);
    await audit(ctx(context).supabase, user, "connect", "integration", integ.id, null, { provider: "google_calendar", account: email });
    return redirectWithFlash(request, BACK, { type: "success", message: `Google Kalender verbunden${email ? ` (${email})` : ""}.` }, { headers });
  } catch (e) {
    return redirectWithFlash(request, BACK, { type: "error", message: `Google-Verbindung fehlgeschlagen: ${e instanceof Error ? e.message : e}` }, { headers });
  }
}
