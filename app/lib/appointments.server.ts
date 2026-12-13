// Terminlogik der App. Datenänderungen laufen über den Nutzer-Client (RLS);
// Integrationen (Google, Versand) über den Kern mit privilegiertem Client –
// erst nachdem der Besitz über RLS bestätigt wurde.
import type { SupabaseClient } from "@supabase/supabase-js";

import { afterAppointmentSaved, busyIntervals } from "../../supabase/functions/_shared/automation.ts";
import { findConflicts } from "../../supabase/functions/_shared/scheduling.ts";
import { addMonths, formatDateTimeDE, zonedToUtc } from "../../supabase/functions/_shared/time.ts";
import type { SessionUser } from "./context";
import { coreCtx } from "./supabase.server";

export async function audit(
  supabase: SupabaseClient,
  user: SessionUser,
  action: string,
  entityType: string,
  entityId: string | null,
  oldValues?: unknown,
  newValues?: unknown,
) {
  await supabase.from("audit_logs").insert({
    user_id: user.id,
    action,
    entity_type: entityType,
    entity_id: entityId,
    old_values: oldValues ?? null,
    new_values: newValues ?? null,
  });
}

export type Conflict = { start: string; end: string; label: string };

/** Prüft Überschneidungen mit Terminen, Sperrzeiten und Google Kalender. */
export async function checkConflicts(
  user: SessionUser,
  start: Date,
  end: Date,
  excludeAppointmentId?: string,
): Promise<{ conflicts: Conflict[]; googleError: string | null }> {
  const { busy, googleError } = await busyIntervals(coreCtx(), user.id, start, end, { excludeAppointmentId });
  const conflicts = findConflicts({ start: start.getTime(), end: end.getTime() }, busy).map((c) => ({
    start: new Date(c.start).toISOString(),
    end: new Date(c.end).toISOString(),
    label: c.label ?? "Belegt",
  }));
  return { conflicts, googleError };
}

export function describeConflicts(conflicts: Conflict[]): string {
  return conflicts.map((c) => `${c.label}: ${formatDateTimeDE(c.start)}`).join(" · ");
}

type NewAppointment = {
  customer_id: string;
  heating_system_id: string;
  assigned_employee_id: string | null;
  title: string;
  date: string;
  start_time: string;
  duration_minutes: number;
  description: string | null;
  internal_notes: string | null;
  interval_months?: number;
  notify_customer: boolean;
  notify_technician: boolean;
  allow_conflict: boolean;
  idempotency_key: string;
};

export type CreateResult =
  | { ok: true; id: string; duplicate: boolean; integration: Record<string, unknown> }
  | { ok: false; error: string; field?: string; conflicts?: Conflict[] };

export async function createAppointment(
  supabase: SupabaseClient,
  user: SessionUser,
  input: NewAppointment,
): Promise<CreateResult> {
  // Doppelt abgeschickt? → bestehenden Termin zurückgeben
  const { data: existing } = await supabase
    .from("appointments")
    .select("id")
    .eq("idempotency_key", input.idempotency_key)
    .maybeSingle();
  if (existing) return { ok: true, id: existing.id, duplicate: true, integration: {} };

  // Anlage gehört zum Kunden? (RLS stellt sicher, dass beides dem Nutzer gehört)
  const { data: system } = await supabase
    .from("heating_systems")
    .select("id, customer_id")
    .eq("id", input.heating_system_id)
    .maybeSingle();
  if (!system || system.customer_id !== input.customer_id) {
    return { ok: false, error: "Die Heizungsanlage gehört nicht zum gewählten Kunden.", field: "heating_system_id" };
  }

  const start = zonedToUtc(input.date, input.start_time);
  const end = new Date(start.getTime() + input.duration_minutes * 60_000);
  if (start.getTime() < Date.now() - 24 * 3_600_000) {
    return { ok: false, error: "Der Termin liegt in der Vergangenheit.", field: "date" };
  }

  if (!input.allow_conflict) {
    const { conflicts, googleError } = await checkConflicts(user, start, end);
    if (conflicts.length) {
      return { ok: false, error: `Terminkonflikt: ${describeConflicts(conflicts)}`, conflicts };
    }
    if (googleError) {
      return {
        ok: false,
        error: `Google Kalender konnte nicht geprüft werden (${googleError}). Termin trotzdem speichern?`,
        conflicts: [],
      };
    }
  }

  // Wartungsplan anlegen/verknüpfen
  let planId: string | null = null;
  const { data: plan } = await supabase
    .from("maintenance_plans")
    .select("id, interval_months")
    .eq("heating_system_id", input.heating_system_id)
    .eq("is_active", true)
    .order("created_at")
    .limit(1)
    .maybeSingle();
  if (plan) {
    planId = plan.id;
    if (input.interval_months && input.interval_months !== plan.interval_months) {
      await supabase.from("maintenance_plans").update({ interval_months: input.interval_months }).eq("id", plan.id);
    }
  } else if (input.interval_months && input.interval_months > 0) {
    const { data: profile } = await supabase.from("profiles").select("default_lead_days").eq("id", user.id).single();
    const { data: created } = await supabase
      .from("maintenance_plans")
      .insert({
        user_id: user.id,
        customer_id: input.customer_id,
        heating_system_id: input.heating_system_id,
        plan_name: input.interval_months === 12 ? "Jährliche Wartung" : `Wartung alle ${input.interval_months} Monate`,
        interval_months: input.interval_months,
        next_due_date: input.date,
        scheduling_lead_days: profile?.default_lead_days ?? 30,
      })
      .select("id")
      .single();
    planId = created?.id ?? null;
  }

  const { data: appt, error } = await supabase
    .from("appointments")
    .insert({
      user_id: user.id,
      customer_id: input.customer_id,
      heating_system_id: input.heating_system_id,
      maintenance_plan_id: planId,
      assigned_employee_id: input.assigned_employee_id,
      title: input.title,
      description: input.description,
      internal_notes: input.internal_notes,
      starts_at: start.toISOString(),
      ends_at: end.toISOString(),
      status: "planned",
      is_automatic: false,
      idempotency_key: input.idempotency_key,
    })
    .select("id")
    .single();

  if (error?.code === "23505") {
    const { data: again } = await supabase
      .from("appointments")
      .select("id")
      .eq("idempotency_key", input.idempotency_key)
      .maybeSingle();
    if (again) return { ok: true, id: again.id, duplicate: true, integration: {} };
  }
  if (error || !appt) return { ok: false, error: `Speichern fehlgeschlagen: ${error?.message ?? "unbekannt"}` };

  if (planId) {
    await supabase
      .from("maintenance_plans")
      .update({ scheduling_status: "ok", scheduling_note: null })
      .eq("id", planId);
  }
  await audit(supabase, user, "create", "appointment", appt.id, null, { starts_at: start.toISOString() });

  const integration = await afterAppointmentSaved(coreCtx(), appt.id, "created", {
    notifyCustomer: input.notify_customer,
    notifyTechnician: input.notify_technician,
  });
  return { ok: true, id: appt.id, duplicate: false, integration };
}

export async function rescheduleAppointment(
  supabase: SupabaseClient,
  user: SessionUser,
  id: string,
  input: { date: string; start_time: string; duration_minutes: number; allow_conflict: boolean; notify_customer: boolean },
): Promise<{ ok: true } | { ok: false; error: string; conflicts?: Conflict[] }> {
  const { data: appt } = await supabase.from("appointments").select("*").eq("id", id).maybeSingle();
  if (!appt) return { ok: false, error: "Termin nicht gefunden." };
  if (appt.status === "completed" || appt.status === "cancelled") {
    return { ok: false, error: "Abgeschlossene oder abgesagte Termine können nicht verschoben werden." };
  }
  const start = zonedToUtc(input.date, input.start_time);
  const end = new Date(start.getTime() + input.duration_minutes * 60_000);
  if (!input.allow_conflict) {
    const { conflicts, googleError } = await checkConflicts(user, start, end, id);
    if (conflicts.length) return { ok: false, error: `Terminkonflikt: ${describeConflicts(conflicts)}`, conflicts };
    if (googleError) return { ok: false, error: `Google Kalender nicht erreichbar (${googleError}).`, conflicts: [] };
  }
  const { error } = await supabase
    .from("appointments")
    .update({
      starts_at: start.toISOString(),
      ends_at: end.toISOString(),
      status: appt.status === "overdue" || appt.status === "rescheduled" ? "planned" : appt.status,
      customer_response: null,
      customer_response_note: null,
      customer_response_at: null,
      reminder_sent_at: null,
    })
    .eq("id", id);
  if (error) return { ok: false, error: error.message };
  await audit(supabase, user, "reschedule", "appointment", id, { starts_at: appt.starts_at }, { starts_at: start.toISOString() });
  await afterAppointmentSaved(coreCtx(), id, "changed", { notifyCustomer: input.notify_customer });
  return { ok: true };
}

export async function updateAppointmentDetails(
  supabase: SupabaseClient,
  user: SessionUser,
  id: string,
  input: { title: string; description: string | null; internal_notes: string | null; assigned_employee_id: string | null },
) {
  const { error } = await supabase.from("appointments").update(input).eq("id", id);
  if (error) return { ok: false as const, error: error.message };
  await audit(supabase, user, "update", "appointment", id, null, input);
  // Titel/Beschreibung auch in Google aktualisieren, ohne Kunden erneut zu informieren
  await afterAppointmentSaved(coreCtx(), id, "changed", { notifyCustomer: false, notifyTechnician: false });
  return { ok: true as const };
}

export async function setAppointmentStatus(
  supabase: SupabaseClient,
  user: SessionUser,
  id: string,
  status: "confirmed" | "in_progress" | "customer_absent" | "planned",
) {
  const { error } = await supabase.from("appointments").update({ status }).eq("id", id).not("status", "in", "(completed,cancelled)");
  if (error) return { ok: false as const, error: error.message };
  await audit(supabase, user, "status", "appointment", id, null, { status });
  return { ok: true as const };
}

export async function cancelAppointment(
  supabase: SupabaseClient,
  user: SessionUser,
  id: string,
  reason: string | null,
  notifyCustomer: boolean,
) {
  const { data, error } = await supabase
    .from("appointments")
    .update({ status: "cancelled", cancellation_reason: reason })
    .eq("id", id)
    .not("status", "in", "(completed,cancelled)")
    .select("id")
    .maybeSingle();
  if (error) return { ok: false as const, error: error.message };
  if (!data) return { ok: false as const, error: "Termin ist bereits abgeschlossen oder abgesagt." };
  await audit(supabase, user, "cancel", "appointment", id, null, { reason });
  await afterAppointmentSaved(coreCtx(), id, "cancelled", { notifyCustomer, notifyTechnician: false });
  return { ok: true as const };
}

/** Vorschlag für den nächsten Termin nach Abschluss. */
export function nextDueFrom(dateISO: string, intervalMonths: number): string {
  return addMonths(dateISO, intervalMonths);
}
