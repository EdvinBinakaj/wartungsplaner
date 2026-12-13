// DSGVO-Datenexport: alle Daten des Betriebs (oder eines Kunden) als JSON.
import { data } from "react-router";

import type { Route } from "./+types/export";
import { requireAuthMiddleware } from "~/lib/auth.server";
import { supabaseContext, userContext } from "~/lib/context";
import { todayInTz } from "../../../supabase/functions/_shared/time.ts";

export const middleware: Route.MiddlewareFunction[] = [requireAuthMiddleware];

const TABLES = [
  "customers",
  "heating_systems",
  "maintenance_plans",
  "appointments",
  "maintenance_reports",
  "maintenance_report_items",
  "attachments",
  "notification_logs",
  "employees",
  "working_hours",
  "blocked_times",
  "manual_tasks",
  "audit_logs",
] as const;

const BY_CUSTOMER: Partial<Record<(typeof TABLES)[number], string>> = {
  customers: "id",
  heating_systems: "customer_id",
  maintenance_plans: "customer_id",
  appointments: "customer_id",
  maintenance_reports: "customer_id",
  attachments: "customer_id",
  notification_logs: "customer_id",
  manual_tasks: "customer_id",
};

export async function loader({ request, context }: Route.LoaderArgs) {
  const supabase = context.get(supabaseContext)!;
  const user = context.get(userContext)!;
  const customerId = new URL(request.url).searchParams.get("kunde");
  if (customerId && !/^[0-9a-f-]{36}$/i.test(customerId)) throw data("Ungültige Kunden-ID", { status: 400 });

  const out: Record<string, unknown> = {
    exportiert_am: new Date().toISOString(),
    umfang: customerId ? `Kunde ${customerId}` : "Gesamter Betrieb",
  };
  if (!customerId) {
    const [{ data: profile }, { data: prefs }] = await Promise.all([
      supabase.from("profiles").select("*").eq("id", user.id).single(),
      supabase.from("notification_preferences").select("*").eq("user_id", user.id).maybeSingle(),
    ]);
    out.profil = profile;
    out.benachrichtigungseinstellungen = prefs;
  }
  for (const t of TABLES) {
    if (customerId && !BY_CUSTOMER[t]) continue;
    const rows: unknown[] = [];
    for (let from = 0; ; from += 1000) {
      let q = supabase.from(t).select("*").range(from, from + 999);
      if (customerId) q = q.eq(BY_CUSTOMER[t]!, customerId);
      const { data: page, error } = await q;
      if (error) throw data(`Export fehlgeschlagen (${t}): ${error.message}`, { status: 500 });
      rows.push(...(page ?? []));
      if (!page || page.length < 1000) break;
    }
    out[t] = rows;
  }
  const name = customerId ? `kundendaten-${customerId.slice(0, 8)}-${todayInTz()}.json` : `wartungsmanager-export-${todayInTz()}.json`;
  return new Response(JSON.stringify(out, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
