import { CalendarDays, CheckCircle2, Mail, MessageCircle, Smartphone, XCircle } from "lucide-react";
import { redirect, useFetcher } from "react-router";

import type { Route } from "./+types/integrations";
import { Button } from "~/components/ui/button";
import { Alert, Badge, Card, CardHeader } from "~/components/ui/display";
import { audit } from "~/lib/appointments.server";
import { ctx } from "~/lib/auth.server";
import { getCoreEnv, integrationStatus } from "~/lib/env.server";
import { dataWithFlash } from "~/lib/flash.server";
import { INTEGRATION_LABELS } from "~/lib/labels";
import { createOAuthState } from "~/lib/oauth.server";
import { coreCtx } from "~/lib/supabase.server";
import { googleAuthUrl } from "../../../../supabase/functions/_shared/google.ts";
import { formatDateTimeDE } from "../../../../supabase/functions/_shared/time.ts";

export const meta = () => [{ title: "Integrationen · Einstellungen" }];

export async function loader({ context }: Route.LoaderArgs) {
  const { supabase } = ctx(context);
  const { data: google } = await supabase.from("integrations").select("*").eq("provider", "google_calendar").maybeSingle();
  return { google, status: integrationStatus(), appUrl: getCoreEnv().appUrl };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { supabase, user } = ctx(context);
  const fd = await request.formData();
  const intent = fd.get("intent");
  if (intent === "connect-google") {
    const env = getCoreEnv();
    if (!env.google) return dataWithFlash(request, { ok: false }, { type: "error", message: "GOOGLE_CLIENT_ID und GOOGLE_CLIENT_SECRET fehlen in der .env." });
    const { state, setCookie } = await createOAuthState(user.id);
    return redirect(googleAuthUrl(env, state), { headers: { "Set-Cookie": setCookie } });
  }
  if (intent === "disconnect-google") {
    const { data: integ } = await supabase.from("integrations").select("id").eq("provider", "google_calendar").maybeSingle();
    if (integ) {
      const { admin } = coreCtx();
      await admin.from("integration_secrets").delete().eq("integration_id", integ.id);
      await supabase.from("integrations").update({ is_connected: false, settings: {}, last_error: null }).eq("id", integ.id);
      await audit(supabase, user, "disconnect", "integration", integ.id);
    }
    return dataWithFlash(request, { ok: true }, { type: "success", message: "Google Kalender getrennt. Bestehende Kalendereinträge bleiben in Google erhalten." });
  }
  if (intent === "sync-google") {
    const { runAutomationForUser } = await import("../../../../supabase/functions/_shared/automation.ts");
    const s = await runAutomationForUser(coreCtx(), user.id, "manual");
    return dataWithFlash(
      request,
      { ok: s.errors.length === 0 },
      s.errors.length
        ? { type: "error", message: `Synchronisierung mit Fehlern: ${s.errors.join("; ")}` }
        : { type: "success", message: `${s.google_changes} Änderung(en) aus Google übernommen.` },
    );
  }
  return { ok: false };
}

const PROVIDERS = [
  { key: "resend", icon: Mail, text: "Versand von E-Mails an Kunden und an Sie." },
  { key: "twilio", icon: Smartphone, text: "Versand von SMS (Absendernummer bei Twilio)." },
  { key: "whatsapp", icon: MessageCircle, text: "WhatsApp Business Cloud API. Für Erstkontakt ist eine genehmigte Vorlage (WHATSAPP_TEMPLATE_NAME) nötig." },
] as const;

export default function Integrations({ loaderData: d }: Route.ComponentProps) {
  const f = useFetcher();
  const g = d.google;
  const gStatus = d.status.google_calendar;
  return (
    <div className="space-y-6">
      <Card padded={false}>
        <CardHeader icon={CalendarDays} title="Google Kalender" description="Termine werden in Ihren Google Kalender eingetragen; Belegungen aus Google werden bei der Planung berücksichtigt. Änderungen in Google werden übernommen." />
        <div className="space-y-4 p-5">
          {!gStatus.configured ? (
            <Alert type="warning" title="Nicht konfiguriert">
              In der Datei <code>.env</code> fehlen: {gStatus.missing.join(", ")}. Weiterleitungs-URL in der Google Cloud Console: <code>{d.appUrl}/einstellungen/google/callback</code>
            </Alert>
          ) : g?.is_connected ? (
            <>
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <Badge tone="green" dot>
                  Verbunden
                </Badge>
                <span className="text-gray-700">{g.external_account_name ?? g.external_account_id}</span>
                {g.last_sync_at && <span className="text-gray-500">Letzte Synchronisierung {formatDateTimeDE(g.last_sync_at)}</span>}
              </div>
              {g.last_error && <Alert type="error">{g.last_error}</Alert>}
              <f.Form method="post" className="flex flex-wrap gap-2">
                <Button type="submit" name="intent" value="sync-google" variant="secondary" loading={f.state !== "idle" && f.formData?.get("intent") === "sync-google"}>
                  Jetzt synchronisieren
                </Button>
                <Button type="submit" name="intent" value="disconnect-google" variant="ghost">
                  Trennen
                </Button>
              </f.Form>
            </>
          ) : (
            <>
              {g?.last_error && <Alert type="error">{g.last_error}</Alert>}
              <form method="post">
                <input type="hidden" name="intent" value="connect-google" />
                <Button type="submit" icon={<CalendarDays className="size-4" />}>
                  Mit Google Kalender verbinden
                </Button>
              </form>
            </>
          )}
        </div>
      </Card>

      <Card padded={false}>
        <CardHeader title="Nachrichtenversand" description="Zugangsdaten werden ausschließlich serverseitig über Umgebungsvariablen gelesen." />
        <ul className="divide-y divide-gray-100">
          {PROVIDERS.map((p) => {
            const s = d.status[p.key];
            return (
              <li key={p.key} className="flex flex-wrap items-start gap-4 px-5 py-4">
                <p.icon className="mt-0.5 size-5 text-gray-400" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-gray-900">{INTEGRATION_LABELS[p.key]}</p>
                  <p className="text-sm text-gray-500">{p.text}</p>
                  {!s.configured && <p className="mt-1 text-xs text-amber-700">Fehlende Variablen: {s.missing.join(", ")}</p>}
                </div>
                {s.configured ? (
                  <span className="flex items-center gap-1 text-sm text-green-700">
                    <CheckCircle2 className="size-4" /> Eingerichtet
                  </span>
                ) : (
                  <span className="flex items-center gap-1 text-sm text-gray-500">
                    <XCircle className="size-4" /> Nicht eingerichtet
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        <p className="border-t border-gray-100 px-5 py-3 text-xs text-gray-500">
          Variablen in <code>.env</code> eintragen und den Server neu starten. Für die Hintergrund-Automatik dieselben Werte als Supabase-Secrets setzen (siehe README).
        </p>
      </Card>
    </div>
  );
}
