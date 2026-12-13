// Manueller Start der Automatik für den eingeloggten Betrieb (gleiche Logik wie der Cron-Job).
import { data } from "react-router";

import type { Route } from "./+types/automation";
import { requireAuthMiddleware } from "~/lib/auth.server";
import { userContext } from "~/lib/context";
import { coreCtx } from "~/lib/supabase.server";
import { runAutomationForUser } from "../../../supabase/functions/_shared/automation.ts";

export const middleware: Route.MiddlewareFunction[] = [requireAuthMiddleware];

export async function action({ context }: Route.ActionArgs) {
  const user = context.get(userContext)!;
  try {
    const s = await runAutomationForUser(coreCtx(), user.id, "manual");
    const parts = [
      `${s.plans_checked} fällige Wartungspläne geprüft`,
      `${s.appointments_created} Termine automatisch geplant`,
      s.needs_manual ? `${s.needs_manual} benötigen manuelle Planung` : null,
      s.reminders_sent ? `${s.reminders_sent} Erinnerungen versendet` : null,
      s.retried ? `${s.retried} Nachrichten erneut gesendet` : null,
      s.google_changes ? `${s.google_changes} Änderungen aus Google übernommen` : null,
    ].filter(Boolean);
    return {
      ok: s.errors.length === 0,
      message: s.errors.length ? `${parts.join(" · ")}. Fehler: ${s.errors.join("; ")}` : `${parts.join(" · ")}.`,
    };
  } catch (e) {
    return data({ ok: false, message: `Automatik fehlgeschlagen: ${e instanceof Error ? e.message : e}` }, { status: 500 });
  }
}

export function loader() {
  throw data("Nur POST erlaubt", { status: 405 });
}
