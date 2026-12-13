// Zentrales Benachrichtigungssystem.
// * Kanal nur mit dokumentierter Einwilligung + aktivierter Einstellung + konfiguriertem Provider
// * Kein passender Kanal → manuelle Aufgabe
// * Jede Nachricht wird protokolliert (notification_logs), dedupe_key verhindert Doppelversand
// * Vorübergehende Fehler werden automatisch wiederholt (max. 3 Versuche)
import type { SupabaseClient } from "@supabase/supabase-js";

import { channelConfigured, confirmationToken, type CoreEnv } from "./config.ts";
import { sendEmail, sendSms, sendWhatsApp, type Attachment, type SendResult } from "./providers.ts";
import { renderTemplate, type TemplateKey } from "./templates.ts";
import { formatDateDE, formatTimeDE } from "./time.ts";
import {
  DEFAULT_PREFERENCES,
  type Appointment,
  type Customer,
  type HeatingSystem,
  type NotificationChannel,
  type NotificationPreferences,
  type Profile,
} from "./types.ts";

export type CoreCtx = { admin: SupabaseClient; env: CoreEnv; now?: Date };

export const MAX_RETRIES = 3;
const CHANNEL_LABEL: Record<NotificationChannel, string> = {
  email: "E-Mail",
  sms: "SMS",
  whatsapp: "WhatsApp",
};

const isUniqueViolation = (e: { code?: string } | null) => e?.code === "23505";

// ---------- Laden ----------

export async function loadPreferences(admin: SupabaseClient, userId: string): Promise<NotificationPreferences> {
  const { data } = await admin.from("notification_preferences").select("*").eq("user_id", userId).maybeSingle();
  if (data) return { ...DEFAULT_PREFERENCES, ...data } as NotificationPreferences;
  await admin
    .from("notification_preferences")
    .upsert({ user_id: userId }, { onConflict: "user_id", ignoreDuplicates: true });
  return { user_id: userId, ...DEFAULT_PREFERENCES };
}

export async function loadProfile(admin: SupabaseClient, userId: string): Promise<Profile> {
  const { data, error } = await admin.from("profiles").select("*").eq("id", userId).single();
  if (error || !data) throw new Error(`Profil ${userId} nicht gefunden.`);
  return data as Profile;
}

export type AppointmentBundle = {
  appointment: Appointment;
  customer: Customer;
  system: HeatingSystem | null;
  profile: Profile;
  prefs: NotificationPreferences;
};

export async function loadAppointmentBundle(
  admin: SupabaseClient,
  appointmentId: string,
): Promise<AppointmentBundle> {
  const { data: appointment, error } = await admin
    .from("appointments")
    .select("*")
    .eq("id", appointmentId)
    .single();
  if (error || !appointment) throw new Error("Termin nicht gefunden.");
  const [{ data: customer }, { data: system }, profile, prefs] = await Promise.all([
    admin.from("customers").select("*").eq("id", appointment.customer_id).single(),
    admin.from("heating_systems").select("*").eq("id", appointment.heating_system_id).maybeSingle(),
    loadProfile(admin, appointment.user_id),
    loadPreferences(admin, appointment.user_id),
  ]);
  if (!customer) throw new Error("Kunde zum Termin nicht gefunden.");
  return {
    appointment: appointment as Appointment,
    customer: customer as Customer,
    system: (system as HeatingSystem) ?? null,
    profile,
    prefs,
  };
}

// ---------- Platzhalter ----------

export function customerName(c: Pick<Customer, "first_name" | "last_name" | "company_name">): string {
  const person = `${c.first_name} ${c.last_name}`.trim();
  return c.company_name ? `${c.company_name}${person ? ` (${person})` : ""}` : person;
}

export function customerAddress(c: Pick<Customer, "street" | "house_number" | "postal_code" | "city">): string {
  return [[c.street, c.house_number].filter(Boolean).join(" "), [c.postal_code, c.city].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");
}

export function systemLabel(s: Pick<HeatingSystem, "system_name" | "manufacturer" | "model"> | null): string {
  if (!s) return "–";
  return [s.system_name, [s.manufacturer, s.model].filter(Boolean).join(" ")].filter(Boolean).join(" – ") || "Heizungsanlage";
}

export async function templateVars(
  env: CoreEnv,
  b: AppointmentBundle,
  extra: Record<string, string> = {},
): Promise<Record<string, string>> {
  const tz = b.profile.timezone || "Europe/Berlin";
  const token = await confirmationToken(env, b.appointment.id);
  const c = b.customer;
  return {
    kunde: customerName(c),
    anrede: c.company_name && !c.last_name ? "Guten Tag" : `Guten Tag ${c.first_name} ${c.last_name}`.trim(),
    datum: formatDateDE(new Date(b.appointment.starts_at), tz),
    uhrzeit: formatTimeDE(b.appointment.starts_at, tz),
    adresse: customerAddress(c) || "–",
    anlage: systemLabel(b.system),
    firma: b.profile.company_name || b.profile.full_name || "",
    telefon: b.profile.phone || "",
    link: `${env.appUrl}/t/${token}`,
    naechster_termin: "",
    details: "",
    ...extra,
  };
}

// ---------- Ereignisse (Fehlerübersicht) ----------

export async function recordSystemEvent(
  admin: SupabaseClient,
  ev: {
    user_id: string;
    kind: string;
    message: string;
    severity?: "info" | "warning" | "error";
    customer_id?: string | null;
    appointment_id?: string | null;
    maintenance_plan_id?: string | null;
    notification_log_id?: string | null;
    details?: Record<string, unknown>;
  },
) {
  // Gleiches offenes Ereignis nicht mehrfach anlegen
  let q = admin
    .from("system_events")
    .select("id, retry_count")
    .eq("user_id", ev.user_id)
    .eq("kind", ev.kind)
    .is("resolved_at", null);
  q = ev.appointment_id ? q.eq("appointment_id", ev.appointment_id) : q.is("appointment_id", null);
  q = ev.maintenance_plan_id ? q.eq("maintenance_plan_id", ev.maintenance_plan_id) : q.is("maintenance_plan_id", null);
  q = ev.notification_log_id ? q.eq("notification_log_id", ev.notification_log_id) : q.is("notification_log_id", null);
  const { data: existing } = await q.limit(1).maybeSingle();
  if (existing) {
    await admin
      .from("system_events")
      .update({ message: ev.message, retry_count: existing.retry_count + 1, details: ev.details ?? {} })
      .eq("id", existing.id);
    return existing.id as string;
  }
  const { data } = await admin
    .from("system_events")
    .insert({ severity: "error", details: {}, ...ev })
    .select("id")
    .single();
  return data?.id as string | undefined;
}

export async function resolveSystemEvents(
  admin: SupabaseClient,
  filter: { user_id: string; kind: string; appointment_id?: string; maintenance_plan_id?: string },
) {
  let q = admin
    .from("system_events")
    .update({ resolved_at: new Date().toISOString() })
    .eq("user_id", filter.user_id)
    .eq("kind", filter.kind)
    .is("resolved_at", null);
  if (filter.appointment_id) q = q.eq("appointment_id", filter.appointment_id);
  if (filter.maintenance_plan_id) q = q.eq("maintenance_plan_id", filter.maintenance_plan_id);
  await q;
}

export async function createManualTask(
  admin: SupabaseClient,
  task: {
    user_id: string;
    task_type: string;
    title: string;
    details?: string;
    customer_id?: string | null;
    appointment_id?: string | null;
    maintenance_plan_id?: string | null;
    dedupe_key: string;
  },
) {
  const { error } = await admin.from("manual_tasks").insert(task);
  if (error && !isUniqueViolation(error)) throw error;
}

// ---------- Versand ----------

type DeliverInput = {
  userId: string;
  customerId: string | null;
  appointmentId: string | null;
  recipientType: "customer" | "technician";
  channel: NotificationChannel;
  recipient: string;
  templateKey: TemplateKey;
  subject: string;
  message: string;
  dedupeKey: string;
  brand: string;
  replyTo?: string | null;
  attachments?: Attachment[];
};

export type DeliverResult = { status: "sent" | "failed" | "duplicate"; logId?: string; error?: string };

async function dispatch(env: CoreEnv, input: Omit<DeliverInput, "dedupeKey">, idempotencyKey: string): Promise<SendResult> {
  switch (input.channel) {
    case "email":
      return sendEmail(env, {
        to: input.recipient,
        subject: input.subject,
        text: input.message,
        brand: input.brand,
        replyTo: input.replyTo,
        attachments: input.attachments,
        idempotencyKey,
      });
    case "sms":
      return sendSms(env, input.recipient, input.message);
    case "whatsapp":
      return sendWhatsApp(env, input.recipient, input.message);
  }
}

async function deliver(ctx: CoreCtx, input: DeliverInput): Promise<DeliverResult> {
  const { admin, env } = ctx;
  const dedupe = `${input.dedupeKey}:${input.recipientType}:${input.channel}`;
  const { data: log, error } = await admin
    .from("notification_logs")
    .insert({
      user_id: input.userId,
      customer_id: input.customerId,
      appointment_id: input.appointmentId,
      recipient_type: input.recipientType,
      channel: input.channel,
      event_type: input.templateKey.split(".")[1],
      template_key: input.templateKey,
      recipient: input.recipient,
      subject: input.subject,
      message: input.message,
      status: "pending",
      dedupe_key: dedupe,
    })
    .select("id")
    .single();
  if (isUniqueViolation(error)) return { status: "duplicate" };
  if (error || !log) throw new Error(`Protokollierung fehlgeschlagen: ${error?.message}`);

  return sendLogged(ctx, log.id, input, 0);
}

async function sendLogged(
  ctx: CoreCtx,
  logId: string,
  input: Omit<DeliverInput, "dedupeKey">,
  previousRetries: number,
): Promise<DeliverResult> {
  const { admin, env } = ctx;
  const result = await dispatch(env, input, `log-${logId}-${previousRetries}`);
  const now = new Date();
  if (result.ok) {
    await admin
      .from("notification_logs")
      .update({
        status: "sent",
        sent_at: now.toISOString(),
        provider_message_id: result.providerId,
        error_message: null,
        next_retry_at: null,
      })
      .eq("id", logId);
    await admin
      .from("system_events")
      .update({ resolved_at: now.toISOString() })
      .eq("notification_log_id", logId)
      .is("resolved_at", null);
    return { status: "sent", logId };
  }

  // previousRetries = Anzahl der Wiederholungen inkl. dieses Versuchs (Erstversand = 0)
  const retries = previousRetries;
  const canRetry = result.transient && retries < MAX_RETRIES;
  await admin
    .from("notification_logs")
    .update({
      status: "failed",
      error_message: result.error,
      retry_count: retries,
      next_retry_at: canRetry ? new Date(now.getTime() + 15 * 60_000 * 2 ** retries).toISOString() : null,
    })
    .eq("id", logId);
  await recordSystemEvent(admin, {
    user_id: input.userId,
    kind: "notification",
    message: `${CHANNEL_LABEL[input.channel]} an ${input.recipient} fehlgeschlagen: ${result.error}`,
    customer_id: input.customerId,
    appointment_id: input.appointmentId,
    notification_log_id: logId,
    details: { channel: input.channel, template: input.templateKey, will_retry: canRetry },
  });
  return { status: "failed", logId, error: result.error };
}

// ---------- Kanalwahl ----------

function customerAddressFor(c: Customer, channel: NotificationChannel): string | null {
  if (channel === "email") return c.email?.trim() || null;
  return (c.mobile_phone || c.phone)?.trim() || null;
}

export function customerChannelStatus(
  env: CoreEnv,
  c: Customer,
  prefs: NotificationPreferences,
): Record<NotificationChannel, { ok: boolean; reason?: string }> {
  const check = (ch: NotificationChannel) => {
    const consent = ch === "email" ? c.email_consent : ch === "sms" ? c.sms_consent : c.whatsapp_consent;
    const enabled =
      ch === "email" ? prefs.customer_email_enabled : ch === "sms" ? prefs.customer_sms_enabled : prefs.customer_whatsapp_enabled;
    if (!consent) return { ok: false, reason: "keine Einwilligung" };
    if (!customerAddressFor(c, ch)) return { ok: false, reason: ch === "email" ? "keine E-Mail-Adresse" : "keine Mobilnummer" };
    if (!enabled) return { ok: false, reason: "in den Einstellungen deaktiviert" };
    if (!channelConfigured(env, ch)) return { ok: false, reason: "Anbieter nicht konfiguriert" };
    return { ok: true };
  };
  return { email: check("email"), sms: check("sms"), whatsapp: check("whatsapp") };
}

export function pickCustomerChannel(env: CoreEnv, c: Customer, prefs: NotificationPreferences): NotificationChannel | null {
  const status = customerChannelStatus(env, c, prefs);
  const order: NotificationChannel[] = [
    ...(c.preferred_contact_method ? [c.preferred_contact_method] : []),
    "email",
    "whatsapp",
    "sms",
  ];
  return order.find((ch) => status[ch].ok) ?? null;
}

const EVENT_TOGGLE: Partial<Record<TemplateKey, keyof NotificationPreferences>> = {
  "customer.appointment_created": "notify_on_appointment_created",
  "customer.appointment_changed": "notify_on_appointment_changed",
  "customer.appointment_cancelled": "notify_on_appointment_changed",
  "customer.appointment_reminder": "notify_before_appointment",
  "customer.maintenance_completed": "notify_after_maintenance",
  "customer.followup_created": "notify_on_followup_created",
  "technician.appointment_created": "notify_on_appointment_created",
  "technician.appointment_changed": "notify_on_appointment_changed",
  "technician.appointment_reminder": "notify_before_appointment",
};

export async function notifyCustomer(
  ctx: CoreCtx,
  b: AppointmentBundle,
  key: TemplateKey,
  dedupeKey: string,
  opts: { extraVars?: Record<string, string>; attachments?: Attachment[]; force?: boolean } = {},
): Promise<DeliverResult | { status: "skipped" | "manual"; reason: string }> {
  const toggle = EVENT_TOGGLE[key];
  if (!opts.force && toggle && !b.prefs[toggle]) return { status: "skipped", reason: "deaktiviert" };
  if (!b.customer.is_active) return { status: "skipped", reason: "Kunde inaktiv" };

  const channel = pickCustomerChannel(ctx.env, b.customer, b.prefs);
  const vars = await templateVars(ctx.env, b, opts.extraVars);
  const { subject, body } = renderTemplate(key, vars, b.prefs.templates);

  if (!channel) {
    const status = customerChannelStatus(ctx.env, b.customer, b.prefs);
    const reasons = (Object.keys(status) as NotificationChannel[])
      .map((ch) => `${CHANNEL_LABEL[ch]}: ${status[ch].reason}`)
      .join(", ");
    await createManualTask(ctx.admin, {
      user_id: b.appointment.user_id,
      task_type: "contact_customer",
      title: `${customerName(b.customer)} manuell informieren: ${subject}`,
      details: `Kein Kommunikationskanal möglich (${reasons}).\n\n${body}`,
      customer_id: b.customer.id,
      appointment_id: b.appointment.id,
      dedupe_key: `${dedupeKey}:manual`,
    });
    return { status: "manual", reason: reasons };
  }

  const result = await deliver(ctx, {
    userId: b.appointment.user_id,
    customerId: b.customer.id,
    appointmentId: b.appointment.id,
    recipientType: "customer",
    channel,
    recipient: customerAddressFor(b.customer, channel)!,
    templateKey: key,
    subject,
    message: channel === "email" ? body : `${subject}\n\n${body}`,
    dedupeKey,
    brand: vars.firma || "Heizungswartung",
    replyTo: b.profile.email,
    attachments: channel === "email" ? opts.attachments : undefined,
  });
  if (result.status === "sent") {
    await ctx.admin.from("appointments").update({ customer_notified: true }).eq("id", b.appointment.id);
  }
  return result;
}

export async function notifyTechnician(
  ctx: CoreCtx,
  input: {
    userId: string;
    key: TemplateKey;
    dedupeKey: string;
    vars: Record<string, string>;
    customerId?: string | null;
    appointmentId?: string | null;
    profile?: Profile;
    prefs?: NotificationPreferences;
  },
): Promise<DeliverResult[]> {
  const profile = input.profile ?? (await loadProfile(ctx.admin, input.userId));
  const prefs = input.prefs ?? (await loadPreferences(ctx.admin, input.userId));
  const toggle = EVENT_TOGGLE[input.key];
  if (toggle && !prefs[toggle]) return [];
  const { subject, body } = renderTemplate(input.key, input.vars, prefs.templates);

  const targets: Array<[NotificationChannel, string | null, boolean]> = [
    ["email", profile.email, prefs.technician_email_enabled],
    ["sms", profile.phone, prefs.technician_sms_enabled],
    ["whatsapp", profile.phone, prefs.technician_whatsapp_enabled],
  ];
  const results: DeliverResult[] = [];
  for (const [channel, recipient, enabled] of targets) {
    if (!enabled || !recipient || !channelConfigured(ctx.env, channel)) continue;
    results.push(
      await deliver(ctx, {
        userId: input.userId,
        customerId: input.customerId ?? null,
        appointmentId: input.appointmentId ?? null,
        recipientType: "technician",
        channel,
        recipient,
        templateKey: input.key,
        subject,
        message: channel === "email" ? body : `${subject}\n\n${body}`,
        dedupeKey: input.dedupeKey,
        brand: "Wartungsmanager",
      }),
    );
  }
  if (results.some((r) => r.status === "sent") && input.appointmentId) {
    await ctx.admin.from("appointments").update({ technician_notified: true }).eq("id", input.appointmentId);
  }
  return results;
}

// ---------- Wiederholung ----------

/** Lädt bei Wartungsberichten das PDF erneut als Anhang. */
async function reportAttachment(admin: SupabaseClient, appointmentId: string | null): Promise<Attachment[] | undefined> {
  if (!appointmentId) return undefined;
  const { data } = await admin
    .from("attachments")
    .select("file_path, file_name")
    .eq("appointment_id", appointmentId)
    .eq("file_type", "pdf_report")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return undefined;
  const file = await admin.storage.from("maintenance-files").download(data.file_path);
  if (file.error || !file.data) return undefined;
  return [{ filename: data.file_name, content: new Uint8Array(await file.data.arrayBuffer()) }];
}

export async function retryNotification(ctx: CoreCtx, logId: string, manual = false): Promise<DeliverResult> {
  const { data: log } = await ctx.admin.from("notification_logs").select("*").eq("id", logId).single();
  if (!log) throw new Error("Protokolleintrag nicht gefunden.");
  if (log.status === "sent" || log.status === "delivered") return { status: "duplicate", logId };
  if (!manual && log.retry_count >= MAX_RETRIES) return { status: "failed", logId, error: "Maximale Versuche erreicht." };

  // Sperre: nur einer darf den Eintrag erneut senden
  const { data: locked } = await ctx.admin
    .from("notification_logs")
    .update({ status: "pending", next_retry_at: null })
    .eq("id", logId)
    .eq("status", log.status)
    .select("id")
    .maybeSingle();
  if (!locked) return { status: "duplicate", logId };

  const profile = await loadProfile(ctx.admin, log.user_id);
  return sendLogged(
    ctx,
    logId,
    {
      userId: log.user_id,
      customerId: log.customer_id,
      appointmentId: log.appointment_id,
      recipientType: log.recipient_type,
      channel: log.channel,
      recipient: log.recipient,
      templateKey: (log.template_key ?? "customer.appointment_created") as TemplateKey,
      subject: log.subject ?? "",
      message: log.message ?? "",
      brand: profile.company_name || "Heizungswartung",
      replyTo: profile.email,
      attachments:
        log.template_key === "customer.maintenance_completed"
          ? await reportAttachment(ctx.admin, log.appointment_id)
          : undefined,
    },
    log.retry_count + 1,
  );
}

export async function retryDueNotifications(ctx: CoreCtx, userId: string): Promise<number> {
  const now = (ctx.now ?? new Date()).toISOString();
  const { data } = await ctx.admin
    .from("notification_logs")
    .select("id")
    .eq("user_id", userId)
    .eq("status", "failed")
    .lt("retry_count", MAX_RETRIES)
    .lte("next_retry_at", now)
    .limit(50);
  let sent = 0;
  for (const row of data ?? []) {
    const r = await retryNotification(ctx, row.id);
    if (r.status === "sent") sent++;
  }
  return sent;
}
