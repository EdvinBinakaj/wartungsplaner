// Wiederverwendbare Abfragen (laufen mit dem Nutzer-Client → RLS).
import type { SupabaseClient } from "@supabase/supabase-js";

import { addDays, todayInTz, zonedToUtc } from "../../supabase/functions/_shared/time.ts";

export const APPOINTMENT_LIST_SELECT =
  "id, title, starts_at, ends_at, status, is_automatic, customer_notified, technician_notified, " +
  "calendar_sync_status, customer_response, maintenance_plan_id, " +
  "customers(id, first_name, last_name, company_name, street, house_number, postal_code, city), " +
  "heating_systems(id, system_name, heating_type, manufacturer, model)";

export type { AppointmentListItem } from "./types";

export function dayRange(tz = "Europe/Berlin", now = new Date()) {
  const today = todayInTz(tz, now);
  return {
    today,
    startOfToday: zonedToUtc(today, "00:00", tz),
    startOfTomorrow: zonedToUtc(addDays(today, 1), "00:00", tz),
    in7Days: zonedToUtc(addDays(today, 8), "00:00", tz),
    in30Days: zonedToUtc(addDays(today, 31), "00:00", tz),
  };
}

export async function customerOptions(supabase: SupabaseClient) {
  const { data } = await supabase
    .from("customers")
    .select("id, first_name, last_name, company_name, customer_number")
    .eq("is_active", true)
    .order("last_name");
  return (data ?? []).map((c) => ({
    value: c.id,
    label: `${c.company_name ? `${c.company_name} – ` : ""}${c.last_name}, ${c.first_name}${c.customer_number ? ` (${c.customer_number})` : ""}`,
  }));
}

export async function systemsByCustomer(supabase: SupabaseClient) {
  const { data } = await supabase
    .from("heating_systems")
    .select("id, customer_id, system_name, heating_type, manufacturer, model")
    .eq("is_active", true)
    .order("created_at");
  return data ?? [];
}

export function pageParams(url: URL, pageSize = 25) {
  const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
  return { page, pageSize, from: (page - 1) * pageSize, to: page * pageSize - 1 };
}

/** Für PostgREST-or()-Filter: Sonderzeichen aus Suchbegriffen entfernen. */
export function sanitizeSearch(q: string): string {
  return q.replace(/[,()*%\\:"']/g, " ").trim().slice(0, 80);
}
