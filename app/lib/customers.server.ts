import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";

import { audit } from "./appointments.server";
import type { SessionUser } from "./context";
import type { customerSchema } from "./validation";

type CustomerInput = z.infer<typeof customerSchema>;

const CHANNELS = ["email", "sms", "whatsapp"] as const;

/** Einwilligungszeitpunkte: bei Erteilung setzen, bei Widerruf entfernen (Widerruf steht im Audit-Log). */
function consentTimestamps(input: CustomerInput, previous?: Record<string, unknown>) {
  const now = new Date().toISOString();
  const out: Record<string, string | null> = {};
  for (const ch of CHANNELS) {
    const given = input[`${ch}_consent`];
    const before = previous?.[`${ch}_consent`] === true;
    if (given && !before) out[`${ch}_consent_at`] = now;
    if (!given) out[`${ch}_consent_at`] = null;
  }
  return out;
}

export async function saveCustomer(
  supabase: SupabaseClient,
  user: SessionUser,
  input: CustomerInput,
  id?: string,
): Promise<{ ok: true; id: string } | { ok: false; error: string; field?: string }> {
  let previous: Record<string, unknown> | undefined;
  if (id) {
    const { data } = await supabase.from("customers").select("*").eq("id", id).maybeSingle();
    if (!data) return { ok: false, error: "Kunde nicht gefunden." };
    previous = data;
  }
  const payload = {
    ...input,
    customer_number: input.customer_number ?? (previous?.customer_number as string | null) ?? null,
    country: input.country ?? "Deutschland",
    ...consentTimestamps(input, previous),
  };
  if (!id && !payload.customer_number) delete (payload as Record<string, unknown>).customer_number; // Trigger vergibt Nummer

  const query = id
    ? supabase.from("customers").update(payload).eq("id", id).select("id").single()
    : supabase.from("customers").insert({ ...payload, user_id: user.id }).select("id").single();
  const { data, error } = await query;
  if (error?.code === "23505") return { ok: false, error: "Diese Kundennummer ist bereits vergeben.", field: "customer_number" };
  if (error || !data) return { ok: false, error: `Speichern fehlgeschlagen: ${error?.message}` };

  const consentChanges = CHANNELS.filter((ch) => previous && previous[`${ch}_consent`] !== input[`${ch}_consent`]).map(
    (ch) => `${ch}:${input[`${ch}_consent`] ? "erteilt" : "widerrufen"}`,
  );
  await audit(supabase, user, id ? "update" : "create", "customer", data.id, null, {
    ...(consentChanges.length ? { consent: consentChanges } : {}),
  });
  return { ok: true, id: data.id };
}

/**
 * Kunde vollständig löschen (DSGVO): Google-Termine entfernen, Dateien im Storage
 * löschen, danach den Datensatz (Anlagen, Pläne, Termine, Protokolle folgen per CASCADE).
 */
export async function deleteCustomer(supabase: SupabaseClient, user: SessionUser, id: string) {
  const { data: customer } = await supabase.from("customers").select("id, customer_number").eq("id", id).maybeSingle();
  if (!customer) return { ok: false as const, error: "Kunde nicht gefunden." };

  const { coreCtx } = await import("./supabase.server");
  const { syncAppointmentToGoogle } = await import("../../supabase/functions/_shared/google.ts");
  const core = coreCtx();
  const { data: appts } = await supabase
    .from("appointments")
    .select("*")
    .eq("customer_id", id)
    .not("calendar_event_id", "is", null)
    .not("status", "in", "(completed,cancelled)");
  for (const a of appts ?? []) {
    await syncAppointmentToGoogle(core.admin, core.env, {
      appointment: { ...a, status: "cancelled" },
      customer: { first_name: "", last_name: "", company_name: null, street: null, house_number: null, postal_code: null, city: null, phone: null, mobile_phone: null },
      system: null,
    });
  }

  const [{ data: systems }, { data: reports }, { data: allAppts }] = await Promise.all([
    supabase.from("heating_systems").select("id").eq("customer_id", id),
    supabase.from("maintenance_reports").select("id").eq("customer_id", id),
    supabase.from("appointments").select("id").eq("customer_id", id),
  ]);
  const filters = [
    `customer_id.eq.${id}`,
    ...(systems ?? []).map((s) => `heating_system_id.eq.${s.id}`),
    ...(reports ?? []).map((r) => `report_id.eq.${r.id}`),
    ...(allAppts ?? []).map((a) => `appointment_id.eq.${a.id}`),
  ];
  const { data: files } = await supabase.from("attachments").select("file_path").or(filters.join(","));
  const paths = (files ?? []).map((f) => f.file_path);
  const { data: sigs } = await supabase.from("maintenance_reports").select("customer_signature_path").eq("customer_id", id);
  for (const s of sigs ?? []) if (s.customer_signature_path) paths.push(s.customer_signature_path);
  for (let i = 0; i < paths.length; i += 100) {
    await supabase.storage.from("maintenance-files").remove(paths.slice(i, i + 100));
  }

  const { error } = await supabase.from("customers").delete().eq("id", id);
  if (error) return { ok: false as const, error: error.message };
  await audit(supabase, user, "delete", "customer", id, { customer_number: customer.customer_number }, { files_removed: paths.length });
  return { ok: true as const };
}
