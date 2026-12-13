// Automatisches Wartungsmanagement.
// Läuft serverseitig: per Cron in der Edge Function "automation" und
// direkt im App-Server (z.B. "Jetzt prüfen", nach dem Speichern eines Termins).
//
// Idempotenz:
//  * appointments_plan_period_uniq  → pro Plan + Fälligkeitsperiode max. ein Termin
//  * notification_logs_dedupe_uniq  → jede Nachricht nur einmal
//  * manual_tasks_dedupe_uniq       → jede Aufgabe nur einmal
import type { SupabaseClient } from "@supabase/supabase-js";

import { confirmationToken, sha256Hex } from "./config.ts";
import { googleBusy, pullGoogleChanges, syncAppointmentToGoogle } from "./google.ts";
import {
  createManualTask,
  customerName,
  customerAddress,
  loadAppointmentBundle,
  loadPreferences,
  loadProfile,
  notifyCustomer,
  notifyTechnician,
  recordSystemEvent,
  resolveSystemEvents,
  retryDueNotifications,
  systemLabel,
  templateVars,
  type AppointmentBundle,
  type CoreCtx,
} from "./notifications.ts";
import { findFreeSlot, type Interval } from "./scheduling.ts";
import { addDays, daysBetween, formatDateDE, todayInTz, zonedToUtc } from "./time.ts";
import type { Appointment, MaintenancePlan, Profile } from "./types.ts";

export type { CoreCtx } from "./notifications.ts";

const ACTIVE_STATUSES = ["planned", "confirmed", "in_progress", "rescheduled", "overdue"];

// ---------- Belegung ----------

export async function busyIntervals(
  ctx: CoreCtx,
  userId: string,
  from: Date,
  to: Date,
  opts: { excludeAppointmentId?: string; includeGoogle?: boolean } = {},
): Promise<{ busy: Interval[]; googleError: string | null }> {
  const { admin } = ctx;
  const [{ data: appts }, { data: blocked }] = await Promise.all([
    admin
      .from("appointments")
      .select("id, starts_at, ends_at, calendar_event_id")
      .eq("user_id", userId)
      .in("status", ACTIVE_STATUSES)
      .lt("starts_at", to.toISOString())
      .gt("ends_at", from.toISOString()),
    admin
      .from("blocked_times")
      .select("starts_at, ends_at, title")
      .eq("user_id", userId)
      .is("employee_id", null)
      .lt("starts_at", to.toISOString())
      .gt("ends_at", from.toISOString()),
  ]);
  const busy: Interval[] = [
    ...(appts ?? [])
      .filter((a) => a.id !== opts.excludeAppointmentId)
      .map((a) => ({ start: Date.parse(a.starts_at), end: Date.parse(a.ends_at), label: "Termin" })),
    ...(blocked ?? []).map((b) => ({ start: Date.parse(b.starts_at), end: Date.parse(b.ends_at), label: b.title })),
  ];

  let googleError: string | null = null;
  if (opts.includeGoogle !== false) {
    try {
      const g = await googleBusy(admin, ctx.env, userId, from, to);
      if (g) {
        // Eigene App-Termine sind bereits enthalten; Google meldet sie erneut – unkritisch,
        // außer beim Verschieben des Termins selbst.
        const own = (appts ?? []).find((a) => a.id === opts.excludeAppointmentId);
        busy.push(
          ...g.filter((x) => !own || !(x.start === Date.parse(own.starts_at) && x.end === Date.parse(own.ends_at))),
        );
      }
    } catch (e) {
      googleError = e instanceof Error ? e.message : String(e);
    }
  }
  return { busy, googleError };
}

// ---------- Nach dem Speichern eines Termins ----------

export type AppointmentChange = "created" | "changed" | "cancelled" | "followup";

/**
 * Wird nach jeder Terminänderung aufgerufen: Google synchronisieren,
 * Kunde + Handwerker informieren, Fehler protokollieren.
 * Mehrfacher Aufruf ist unschädlich (Dedupe-Keys enthalten Startzeit/Status).
 */
export async function afterAppointmentSaved(
  ctx: CoreCtx,
  appointmentId: string,
  change: AppointmentChange,
  opts: { notifyCustomer?: boolean; notifyTechnician?: boolean } = {},
) {
  const { admin, env } = ctx;
  let b = await loadAppointmentBundle(admin, appointmentId);
  const a = b.appointment;

  // Hash immer zum aktuellen Geheimnis passend halten (z.B. nach Setzen von LINK_SECRET)
  const hash = await sha256Hex(await confirmationToken(env, a.id));
  if (a.confirmation_token_hash !== hash) {
    await admin.from("appointments").update({ confirmation_token_hash: hash }).eq("id", a.id);
  }

  // 1. Google Kalender
  const sync = await syncAppointmentToGoogle(admin, env, {
    appointment: a,
    customer: b.customer,
    system: b.system,
  });
  if (sync.status === "failed") {
    await recordSystemEvent(admin, {
      user_id: a.user_id,
      kind: "calendar_sync",
      message: `Google Kalender: ${sync.error}`,
      customer_id: a.customer_id,
      appointment_id: a.id,
    });
    await notifyTechnician(ctx, {
      userId: a.user_id,
      key: "technician.calendar_sync_failed",
      dedupeKey: `calsync-failed:${a.id}:${a.updated_at}`,
      vars: await templateVars(env, b, { details: sync.error }),
      customerId: a.customer_id,
      appointmentId: a.id,
      profile: b.profile,
      prefs: b.prefs,
    });
  } else if (sync.status === "synced" || sync.status === "deleted") {
    await resolveSystemEvents(admin, { user_id: a.user_id, kind: "calendar_sync", appointment_id: a.id });
  }

  b = await loadAppointmentBundle(admin, appointmentId);
  const stamp = `${b.appointment.starts_at}`;
  const results: Record<string, unknown> = { calendar: sync.status };

  // 2. Kunde
  if (opts.notifyCustomer !== false) {
    const key =
      change === "cancelled"
        ? "customer.appointment_cancelled"
        : change === "changed"
          ? "customer.appointment_changed"
          : change === "followup"
            ? "customer.followup_created"
            : "customer.appointment_created";
    results.customer = await notifyCustomer(ctx, b, key, `${key}:${a.id}:${stamp}`);
  }

  // 3. Handwerker
  if (opts.notifyTechnician !== false && change !== "cancelled") {
    const key = change === "changed" ? "technician.appointment_changed" : "technician.appointment_created";
    results.technician = await notifyTechnician(ctx, {
      userId: a.user_id,
      key,
      dedupeKey: `${key}:${a.id}:${stamp}`,
      vars: await templateVars(env, b, { details: a.is_automatic ? " (automatisch geplant)" : "" }),
      customerId: a.customer_id,
      appointmentId: a.id,
      profile: b.profile,
      prefs: b.prefs,
    });
  }
  return results;
}

// ---------- Automatische Planung ----------

type PlanWithRefs = MaintenancePlan & {
  customers: { is_active: boolean; first_name: string; last_name: string; company_name: string | null } | null;
  heating_systems: { is_active: boolean; system_name: string | null; manufacturer: string | null; model: string | null } | null;
};

export type PlanResult =
  | { plan_id: string; result: "scheduled"; appointment_id: string; starts_at: string }
  | { plan_id: string; result: "exists" }
  | { plan_id: string; result: "needs_manual"; reason: string };

/** Suchfenster rund um die Fälligkeit (in lokalen Tagen). */
export function searchWindow(dueDate: string, today: string): { from: string; to: string } {
  const tomorrow = addDays(today, 1);
  if (dueDate <= tomorrow) return { from: tomorrow, to: addDays(tomorrow, 28) };
  const from = addDays(dueDate, -10) < tomorrow ? tomorrow : addDays(dueDate, -10);
  return { from, to: addDays(dueDate, 21) };
}

export async function schedulePlan(
  ctx: CoreCtx,
  plan: PlanWithRefs,
  profile: Profile,
  workingHours: Parameters<typeof findFreeSlot>[0]["workingHours"],
): Promise<PlanResult> {
  const { admin } = ctx;
  const now = ctx.now ?? new Date();
  const tz = profile.timezone || "Europe/Berlin";
  const today = todayInTz(tz, now);

  // Bereits ein Termin für diese Periode oder ein künftiger offener Termin?
  const { data: existing } = await admin
    .from("appointments")
    .select("id, period_due_date, starts_at, status")
    .eq("maintenance_plan_id", plan.id)
    .in("status", ACTIVE_STATUSES)
    .limit(5);
  const hasCurrent = (existing ?? []).some(
    (a) => a.period_due_date === plan.next_due_date || Date.parse(a.starts_at) >= now.getTime(),
  );
  if (hasCurrent) {
    if (plan.scheduling_status !== "ok") {
      await admin.from("maintenance_plans").update({ scheduling_status: "ok", scheduling_note: null }).eq("id", plan.id);
    }
    return { plan_id: plan.id, result: "exists" };
  }

  const win = searchWindow(plan.next_due_date, today);
  const duration = profile.default_duration_minutes || 90;
  const from = zonedToUtc(win.from, "00:00", tz);
  const to = zonedToUtc(addDays(win.to, 1), "00:00", tz);
  const { busy, googleError } = await busyIntervals(ctx, plan.user_id, from, to);

  const failure = async (reason: string): Promise<PlanResult> => {
    await admin
      .from("maintenance_plans")
      .update({
        scheduling_status: "needs_manual",
        scheduling_note: reason,
        last_scheduling_attempt_at: now.toISOString(),
      })
      .eq("id", plan.id);
    await recordSystemEvent(admin, {
      user_id: plan.user_id,
      kind: "scheduling",
      severity: "warning",
      message: `Terminplanung erforderlich: ${reason}`,
      customer_id: plan.customer_id,
      maintenance_plan_id: plan.id,
    });
    const name = plan.customers ? customerName(plan.customers) : "Kunde";
    await notifyTechnician(ctx, {
      userId: plan.user_id,
      key: "technician.scheduling_failed",
      dedupeKey: `sched-failed:${plan.id}:${plan.next_due_date}`,
      vars: {
        kunde: name,
        anlage: systemLabel(plan.heating_systems),
        datum: formatDateDE(plan.next_due_date),
        details: `Fällig am ${formatDateDE(plan.next_due_date)}. ${reason}`,
      },
      customerId: plan.customer_id,
      profile,
    });
    return { plan_id: plan.id, result: "needs_manual", reason };
  };

  // Ohne Google-Abgleich nicht blind planen, wenn Google verbunden, aber gestört ist
  if (googleError) return failure(`Google Kalender nicht erreichbar (${googleError}).`);

  const slot = findFreeSlot({
    fromDate: win.from,
    toDate: win.to,
    durationMinutes: duration,
    workingHours,
    busy,
    notBefore: now.getTime() + 12 * 3_600_000,
    tz,
  });
  if (!slot) {
    return failure(`Kein freier Termin zwischen ${formatDateDE(win.from)} und ${formatDateDE(win.to)}.`);
  }

  const { data: created, error } = await admin
    .from("appointments")
    .insert({
      user_id: plan.user_id,
      customer_id: plan.customer_id,
      heating_system_id: plan.heating_system_id,
      maintenance_plan_id: plan.id,
      period_due_date: plan.next_due_date,
      title: plan.plan_name || "Heizungswartung",
      starts_at: slot.start.toISOString(),
      ends_at: slot.end.toISOString(),
      status: "planned",
      is_automatic: true,
    })
    .select("id, starts_at")
    .single();
  if (error?.code === "23505") return { plan_id: plan.id, result: "exists" };
  if (error || !created) return failure(`Speichern fehlgeschlagen: ${error?.message}`);

  await admin
    .from("maintenance_plans")
    .update({ scheduling_status: "ok", scheduling_note: null, last_scheduling_attempt_at: now.toISOString() })
    .eq("id", plan.id);
  await resolveSystemEvents(admin, { user_id: plan.user_id, kind: "scheduling", maintenance_plan_id: plan.id });
  await afterAppointmentSaved(ctx, created.id, "created");
  return { plan_id: plan.id, result: "scheduled", appointment_id: created.id, starts_at: created.starts_at };
}

// ---------- Erinnerungen ----------

async function sendReminders(ctx: CoreCtx, userId: string, profile: Profile): Promise<number> {
  const { admin } = ctx;
  const now = ctx.now ?? new Date();
  const prefs = await loadPreferences(admin, userId);
  if (!prefs.notify_before_appointment) return 0;
  const maxDays = Math.max(prefs.customer_reminder_days, prefs.technician_reminder_days);
  const { data } = await admin
    .from("appointments")
    .select("id, starts_at")
    .eq("user_id", userId)
    .in("status", ["planned", "confirmed", "rescheduled"])
    .gt("starts_at", now.toISOString())
    .lte("starts_at", new Date(now.getTime() + maxDays * 86_400_000).toISOString());
  let count = 0;
  const today = todayInTz(profile.timezone, now);
  for (const row of data ?? []) {
    const days = daysBetween(today, todayInTz(profile.timezone, new Date(row.starts_at)));
    const b: AppointmentBundle = await loadAppointmentBundle(admin, row.id);
    if (days <= prefs.customer_reminder_days) {
      const r = await notifyCustomer(ctx, b, "customer.appointment_reminder", `reminder:${row.id}:${row.starts_at}`);
      if (r.status === "sent") count++;
    }
    if (days <= prefs.technician_reminder_days) {
      await notifyTechnician(ctx, {
        userId,
        key: "technician.appointment_reminder",
        dedupeKey: `reminder:${row.id}:${row.starts_at}`,
        vars: await templateVars(ctx.env, b),
        customerId: b.customer.id,
        appointmentId: row.id,
        profile: b.profile,
        prefs: b.prefs,
      });
    }
    await admin.from("appointments").update({ reminder_sent_at: now.toISOString() }).eq("id", row.id).is("reminder_sent_at", null);
  }
  return count;
}

// ---------- Google → App ----------

export async function applyGoogleChanges(ctx: CoreCtx, userId: string): Promise<number> {
  const { admin } = ctx;
  let changes;
  try {
    changes = await pullGoogleChanges(admin, ctx.env, userId);
  } catch (e) {
    await recordSystemEvent(admin, {
      user_id: userId,
      kind: "calendar_sync",
      message: `Änderungen aus Google konnten nicht gelesen werden: ${e instanceof Error ? e.message : e}`,
    });
    return 0;
  }
  if (!changes) return 0;
  await resolveSystemEvents(admin, { user_id: userId, kind: "calendar_sync" });

  let applied = 0;
  for (const ch of changes) {
    const { data: a } = await admin
      .from("appointments")
      .select("*")
      .eq("id", ch.appointmentId)
      .eq("user_id", userId)
      .maybeSingle();
    if (!a) continue;
    const appt = a as Appointment;
    if (appt.calendar_event_etag === ch.etag) continue; // eigener Schreibvorgang
    if (appt.status === "completed" || appt.status === "cancelled") {
      await admin.from("appointments").update({ calendar_event_etag: ch.etag }).eq("id", appt.id);
      continue;
    }
    if (ch.kind === "cancelled") {
      await admin
        .from("appointments")
        .update({
          status: "cancelled",
          cancellation_reason: "In Google Kalender gelöscht",
          calendar_event_etag: ch.etag,
          calendar_sync_status: "deleted",
        })
        .eq("id", appt.id);
      await afterSyncChange(ctx, appt.id, "cancelled");
      applied++;
    } else if (ch.startsAt && (ch.startsAt !== new Date(appt.starts_at).toISOString() || ch.endsAt !== new Date(appt.ends_at).toISOString())) {
      await admin
        .from("appointments")
        .update({
          starts_at: ch.startsAt,
          ends_at: ch.endsAt,
          calendar_event_etag: ch.etag,
          calendar_sync_status: "synced",
          calendar_last_synced_at: new Date().toISOString(),
          customer_response: null,
          reminder_sent_at: null,
        })
        .eq("id", appt.id);
      await afterSyncChange(ctx, appt.id, "changed");
      applied++;
    } else {
      await admin.from("appointments").update({ calendar_event_etag: ch.etag }).eq("id", appt.id);
    }
  }
  return applied;
}

/** Benachrichtigungen nach einer Änderung aus Google – ohne zurück nach Google zu schreiben. */
async function afterSyncChange(ctx: CoreCtx, appointmentId: string, change: "changed" | "cancelled") {
  const b = await loadAppointmentBundle(ctx.admin, appointmentId);
  const key = change === "cancelled" ? "customer.appointment_cancelled" : "customer.appointment_changed";
  await notifyCustomer(ctx, b, key, `${key}:${appointmentId}:${b.appointment.starts_at}`);
  await notifyTechnician(ctx, {
    userId: b.appointment.user_id,
    key: "technician.appointment_changed",
    dedupeKey: `technician.appointment_changed:${appointmentId}:${b.appointment.starts_at}:${change}`,
    vars: await templateVars(ctx.env, b, { details: " (in Google Kalender)" }),
    customerId: b.customer.id,
    appointmentId,
    profile: b.profile,
    prefs: b.prefs,
  });
}

// ---------- Gesamtlauf ----------

export type AutomationSummary = {
  user_id: string;
  plans_checked: number;
  appointments_created: number;
  needs_manual: number;
  reminders_sent: number;
  retried: number;
  marked_overdue: number;
  google_changes: number;
  errors: string[];
  results: PlanResult[];
};

export async function runAutomationForUser(
  ctx: CoreCtx,
  userId: string,
  trigger: "cron" | "manual" = "cron",
): Promise<AutomationSummary> {
  const { admin } = ctx;
  const now = ctx.now ?? new Date();
  const summary: AutomationSummary = {
    user_id: userId,
    plans_checked: 0,
    appointments_created: 0,
    needs_manual: 0,
    reminders_sent: 0,
    retried: 0,
    marked_overdue: 0,
    google_changes: 0,
    errors: [],
    results: [],
  };
  const { data: run } = await admin
    .from("automation_runs")
    .insert({ user_id: userId, trigger })
    .select("id")
    .single();

  const step = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      const msg = `${name}: ${e instanceof Error ? e.message : String(e)}`;
      summary.errors.push(msg);
      await recordSystemEvent(admin, { user_id: userId, kind: "automation", message: msg }).catch(() => {});
    }
  };

  const profile = await loadProfile(admin, userId);
  const tz = profile.timezone || "Europe/Berlin";
  const today = todayInTz(tz, now);

  await step("Google-Abgleich", async () => {
    summary.google_changes = await applyGoogleChanges(ctx, userId);
  });

  await step("Überfällige Termine", async () => {
    const { data } = await admin
      .from("appointments")
      .update({ status: "overdue" })
      .eq("user_id", userId)
      .in("status", ["planned", "confirmed", "rescheduled"])
      .lt("ends_at", new Date(now.getTime() - 12 * 3_600_000).toISOString())
      .select("id");
    summary.marked_overdue = data?.length ?? 0;
  });

  if (profile.auto_schedule_enabled) {
    await step("Automatische Planung", async () => {
      const [{ data: plans }, { data: hours }] = await Promise.all([
        admin
          .from("maintenance_plans")
          .select(
            "*, customers(is_active, first_name, last_name, company_name), heating_systems(is_active, system_name, manufacturer, model)",
          )
          .eq("user_id", userId)
          .eq("is_active", true)
          .eq("auto_schedule", true)
          .order("next_due_date"),
        admin.from("working_hours").select("weekday, start_time, end_time, is_available, employee_id").eq("user_id", userId),
      ]);
      for (const plan of (plans ?? []) as PlanWithRefs[]) {
        if (!plan.customers?.is_active || !plan.heating_systems?.is_active) continue;
        const lead = plan.scheduling_lead_days ?? profile.default_lead_days ?? 30;
        if (daysBetween(today, plan.next_due_date) > lead) continue;
        summary.plans_checked++;
        try {
          const r = await schedulePlan(ctx, plan, profile, hours ?? []);
          summary.results.push(r);
          if (r.result === "scheduled") summary.appointments_created++;
          if (r.result === "needs_manual") summary.needs_manual++;
        } catch (e) {
          summary.errors.push(`Plan ${plan.id}: ${e instanceof Error ? e.message : e}`);
        }
      }
    });
  }

  await step("Erinnerungen", async () => {
    summary.reminders_sent = await sendReminders(ctx, userId, profile);
  });

  await step("Wiederholungen", async () => {
    summary.retried = await retryDueNotifications(ctx, userId);
  });

  if (run) {
    await admin
      .from("automation_runs")
      .update({
        finished_at: new Date().toISOString(),
        plans_checked: summary.plans_checked,
        appointments_created: summary.appointments_created,
        needs_manual: summary.needs_manual,
        notifications_sent: summary.reminders_sent + summary.retried,
        errors: summary.errors.length,
        summary,
      })
      .eq("id", run.id);
  }
  return summary;
}

/** Cron: alle Betriebe durchlaufen. */
export async function runAutomationForAll(ctx: CoreCtx): Promise<AutomationSummary[]> {
  const { data: profiles } = await ctx.admin.from("profiles").select("id");
  const out: AutomationSummary[] = [];
  for (const p of profiles ?? []) {
    try {
      out.push(await runAutomationForUser(ctx, p.id, "cron"));
    } catch (e) {
      console.error("automation failed for", p.id, e);
    }
  }
  return out;
}

export { customerAddress, createManualTask };
