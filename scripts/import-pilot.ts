// Übernimmt die Daten des Piloten (data/db.json) in Supabase – additiv und wiederholbar.
// Aufruf:  node scripts/import-pilot.ts <login-email>            (Probelauf, schreibt nichts)
//          node scripts/import-pilot.ts <login-email> --schreiben (importiert)
// Bereits importierte Kunden (Markierung „[Pilot-Import <id>]“ in den Notizen) werden übersprungen.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

import { addMonths, todayInTz, zonedToUtc } from "../supabase/functions/_shared/time.ts";

type PilotCustomer = {
  id: string;
  name: string;
  address?: string;
  email?: string;
  phone?: string;
  contactPerson?: string;
  intervalMonths?: number;
  notes?: string;
  createdAt?: string;
};
type PilotMaintenance = { id: string; customerId: string; date: string; notes?: string };

process.loadEnvFile(".env");
const [email, flag] = process.argv.slice(2);
const write = flag === "--schreiben";
if (!email) {
  console.error("Bitte die Login-E-Mail des Zielkontos angeben.");
  process.exit(1);
}
const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } });
const { data: profile } = await admin.from("profiles").select("id").eq("email", email).maybeSingle();
if (!profile) {
  console.error("Kein Profil mit dieser E-Mail gefunden. Bitte zuerst in der App registrieren.");
  process.exit(1);
}
const userId = profile.id as string;
const db = JSON.parse(readFileSync("data/db.json", "utf8")) as { customers: PilotCustomer[]; maintenances: PilotMaintenance[] };

function splitName(name: string) {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? { first_name: parts.slice(0, -1).join(" "), last_name: parts.at(-1)! } : { first_name: "", last_name: parts[0] || "Unbekannt" };
}
function splitAddress(address = "") {
  const m = address.match(/^(.*?)\s+(\d+\s*\w?)\s*,?\s*(\d{5})\s+(.+)$/);
  return m ? { street: m[1], house_number: m[2], postal_code: m[3], city: m[4] } : { street: address || null, house_number: null, postal_code: null, city: null };
}

let created = 0;
for (const c of db.customers) {
  const marker = `[Pilot-Import ${c.id}]`;
  const { data: exists } = await admin.from("customers").select("id").eq("user_id", userId).ilike("notes", `%${marker}%`).maybeSingle();
  if (exists) {
    console.log(`übersprungen (bereits importiert): ${c.name}`);
    continue;
  }
  const visits = db.maintenances.filter((m) => m.customerId === c.id).sort((a, b) => a.date.localeCompare(b.date));
  const interval = c.intervalMonths ?? 12;
  const last = visits.at(-1)?.date ?? null;
  const next = last ? addMonths(last, interval) : todayInTz();
  console.log(`${write ? "importiere" : "würde importieren"}: ${c.name} – ${visits.length} Wartung(en), nächste fällig ${next}`);
  if (!write) continue;

  const { data: customer, error } = await admin
    .from("customers")
    .insert({
      user_id: userId,
      ...splitName(c.contactPerson || c.name),
      company_name: c.contactPerson ? c.name : null,
      email: c.email || null,
      phone: c.phone || null,
      ...splitAddress(c.address),
      country: "Deutschland",
      // Einwilligungen werden NICHT übernommen – bitte in der Kundenakte dokumentieren.
      notes: [c.notes, marker].filter(Boolean).join("\n"),
    })
    .select("id")
    .single();
  if (error || !customer) throw new Error(`Kunde ${c.name}: ${error?.message}`);
  const { data: system } = await admin
    .from("heating_systems")
    .insert({ user_id: userId, customer_id: customer.id, heating_type: "other", system_name: "Heizungsanlage (aus Pilot)" })
    .select("id")
    .single();
  const { data: plan } = await admin
    .from("maintenance_plans")
    .insert({ user_id: userId, customer_id: customer.id, heating_system_id: system!.id, interval_months: interval, last_maintenance_date: last, next_due_date: next })
    .select("id")
    .single();
  for (const v of visits) {
    const start = zonedToUtc(v.date, "09:00");
    const { data: appt } = await admin
      .from("appointments")
      .insert({
        user_id: userId,
        customer_id: customer.id,
        heating_system_id: system!.id,
        maintenance_plan_id: plan!.id,
        title: "Heizungswartung",
        starts_at: start.toISOString(),
        ends_at: new Date(start.getTime() + 90 * 60_000).toISOString(),
        status: "completed",
        completed_at: start.toISOString(),
        internal_notes: v.notes || null,
        idempotency_key: `pilot:${v.id}`,
      })
      .select("id")
      .single();
    if (appt) {
      await admin.from("maintenance_reports").insert({
        user_id: userId,
        appointment_id: appt.id,
        customer_id: customer.id,
        heating_system_id: system!.id,
        performed_at: start.toISOString(),
        work_description: v.notes || "Wartung (aus Pilot übernommen)",
        materials_used: [],
        create_followup: true,
      });
    }
  }
  created++;
}
console.log(write ? `\n${created} Kunde(n) importiert.` : "\nProbelauf – nichts geschrieben. Mit --schreiben ausführen, um zu importieren.");
