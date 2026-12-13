// Formularvalidierung (läuft serverseitig in Actions).
import { z } from "zod";

import { isISODate, isTime } from "../../supabase/functions/_shared/time.ts";

export type FieldErrors = Record<string, string>;

export type ParseResult<T> =
  | { ok: true; data: T; values: Record<string, string> }
  | { ok: false; errors: FieldErrors; values: Record<string, string> };

export function formValues(fd: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of fd.entries()) if (typeof v === "string") out[k] = v;
  return out;
}

export function parseForm<S extends z.ZodType>(schema: S, fd: FormData): ParseResult<z.infer<S>> {
  const values = formValues(fd);
  const raw: Record<string, unknown> = { ...values };
  // Checkboxen: fehlender Eintrag = false
  for (const key of fd.keys()) if (fd.getAll(key).length > 1) raw[key] = fd.getAll(key);
  const result = schema.safeParse(raw);
  if (result.success) return { ok: true, data: result.data, values };
  const errors: FieldErrors = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join(".") || "_form";
    errors[key] ??= issue.message;
  }
  return { ok: false, errors, values };
}

// ---------- Bausteine ----------

const trimmed = z.string().trim();
export const optionalText = (max = 500) =>
  trimmed
    .max(max, `Maximal ${max} Zeichen.`)
    .optional()
    .transform((v) => (v ? v : null));
export const requiredText = (label: string, max = 200) =>
  trimmed.min(1, `${label} ist erforderlich.`).max(max, `Maximal ${max} Zeichen.`);
export const checkbox = z
  .union([z.literal("on"), z.literal("true"), z.literal("1"), z.literal("")])
  .optional()
  .transform((v) => v === "on" || v === "true" || v === "1");
export const optionalDate = trimmed
  .optional()
  .refine((v) => !v || isISODate(v), "Ungültiges Datum.")
  .transform((v) => (v ? v : null));
export const requiredDate = (label = "Datum") =>
  trimmed.min(1, `${label} ist erforderlich.`).refine((v) => isISODate(v), "Ungültiges Datum.");
export const requiredTime = (label = "Uhrzeit") =>
  trimmed.min(1, `${label} ist erforderlich.`).refine((v) => isTime(v), "Ungültige Uhrzeit (HH:MM).");
export const optionalEmail = trimmed
  .optional()
  .refine((v) => !v || z.email().safeParse(v).success, "Ungültige E-Mail-Adresse.")
  .transform((v) => (v ? v.toLowerCase() : null));
export const optionalPhone = trimmed
  .optional()
  .refine((v) => !v || /^[+\d][\d\s()/-]{4,24}$/.test(v), "Ungültige Telefonnummer.")
  .transform((v) => (v ? v : null));
export const uuid = (label: string) => trimmed.uuid(`${label} auswählen.`);
export const optionalUuid = trimmed
  .optional()
  .refine((v) => !v || z.uuid().safeParse(v).success, "Ungültige Auswahl.")
  .transform((v) => (v ? v : null));
export const intRange = (label: string, min: number, max: number) =>
  z.coerce
    .number({ error: `${label} muss eine Zahl sein.` })
    .int(`${label} muss eine ganze Zahl sein.`)
    .min(min, `${label}: mindestens ${min}.`)
    .max(max, `${label}: höchstens ${max}.`);
export const optionalDecimal = (label: string, max: number) =>
  trimmed
    .optional()
    .transform((v) => (v ? Number(v.replace(",", ".")) : null))
    .refine((v) => v === null || (Number.isFinite(v) && v >= 0 && v <= max), `${label}: ungültiger Wert.`);

// ---------- Formulare ----------

export const customerSchema = z.object({
  customer_number: optionalText(40),
  first_name: requiredText("Vorname", 100),
  last_name: requiredText("Nachname", 100),
  company_name: optionalText(200),
  email: optionalEmail,
  phone: optionalPhone,
  mobile_phone: optionalPhone,
  street: optionalText(200),
  house_number: optionalText(20),
  postal_code: trimmed
    .optional()
    .refine((v) => !v || /^[0-9A-Za-z -]{3,10}$/.test(v), "Ungültige Postleitzahl.")
    .transform((v) => (v ? v : null)),
  city: optionalText(100),
  country: optionalText(100),
  notes: optionalText(5000),
  preferred_contact_method: z.enum(["email", "sms", "whatsapp"]),
  email_consent: checkbox,
  sms_consent: checkbox,
  whatsapp_consent: checkbox,
  is_active: checkbox,
});

export const heatingSystemSchema = z
  .object({
    customer_id: uuid("Kunde"),
    system_name: optionalText(120),
    heating_type: z.enum(["gas", "oil", "heat_pump", "pellet", "wood", "electric", "solar", "hybrid", "other"]),
    manufacturer: optionalText(120),
    model: optionalText(120),
    serial_number: optionalText(120),
    installation_date: optionalDate,
    commissioning_date: optionalDate,
    rated_power_kw: optionalDecimal("Leistung", 10000),
    location_description: optionalText(500),
    warranty_until: optionalDate,
    notes: optionalText(5000),
    is_active: checkbox,
    // optionaler Wartungsplan bei Neuanlage
    create_plan: checkbox,
    plan_interval_months: z.coerce.number().int().min(1).max(120).optional(),
    plan_last_date: optionalDate,
  })
  .refine(
    (d) => !d.installation_date || !d.commissioning_date || d.commissioning_date >= d.installation_date,
    { message: "Inbetriebnahme liegt vor der Installation.", path: ["commissioning_date"] },
  );

export const planSchema = z.object({
  plan_name: requiredText("Bezeichnung", 120),
  interval_months: intRange("Intervall", 1, 120),
  last_maintenance_date: optionalDate,
  next_due_date: requiredDate("Nächste Fälligkeit"),
  auto_schedule: checkbox,
  scheduling_lead_days: intRange("Vorlaufzeit", 1, 365),
  customer_reminder_days: intRange("Kunden-Erinnerung", 0, 60),
  handwerker_reminder_days: intRange("Handwerker-Erinnerung", 0, 60),
  is_active: checkbox,
  notes: optionalText(2000),
});

export const appointmentSchema = z
  .object({
    customer_id: uuid("Kunde"),
    heating_system_id: uuid("Heizungsanlage"),
    assigned_employee_id: optionalUuid,
    title: requiredText("Titel", 120),
    date: requiredDate("Wartungsdatum"),
    start_time: requiredTime("Startzeit"),
    duration_minutes: intRange("Dauer", 15, 720),
    description: optionalText(2000),
    internal_notes: optionalText(5000),
    interval_months: z.coerce.number().int().min(0).max(120).optional(),
    notify_customer: checkbox,
    notify_technician: checkbox,
    allow_conflict: checkbox,
    idempotency_key: trimmed.min(8).max(80),
  });

export const profileSchema = z.object({
  full_name: optionalText(120),
  company_name: optionalText(200),
  phone: optionalPhone,
  address: optionalText(200),
  postal_code: optionalText(10),
  city: optionalText(100),
  country: optionalText(100),
});

export const maintenanceSettingsSchema = z.object({
  default_duration_minutes: intRange("Wartungsdauer", 15, 720),
  default_interval_months: intRange("Wartungsintervall", 1, 120),
  default_lead_days: intRange("Vorlaufzeit", 1, 365),
  auto_schedule_enabled: checkbox,
  technician_reminder_days: intRange("Handwerker-Erinnerung", 0, 60),
  customer_reminder_days: intRange("Kunden-Erinnerung", 0, 60),
});
