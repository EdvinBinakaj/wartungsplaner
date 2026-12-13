// End-to-End-Test des Wartungsablaufs gegen den laufenden Dev-Server (Testbenutzer).
// Legt Testdaten an und löscht sie am Ende wieder. Gibt keine Zugangsdaten aus.
import { readFileSync } from "node:fs";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";

process.loadEnvFile(".env");
const base = process.argv[2] ?? "http://localhost:5173";
const users = JSON.parse(readFileSync(".test-users.local.json", "utf8")) as Array<{ email: string; password: string }>;
const jar = new Map<string, string>();
const sb = createServerClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!, {
  cookies: {
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    setAll: (list) => list.forEach((c) => (c.value ? jar.set(c.name, c.value) : jar.delete(c.name))),
  },
});
const { error } = await sb.auth.signInWithPassword({ email: users[0].email, password: users[0].password });
if (error) throw new Error(`Login fehlgeschlagen: ${error.message}`);
const cookie = [...jar].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("; ");

let failures = 0;
const check = (ok: boolean, label: string, extra = "") => {
  console.log(ok ? "OK  " : "FAIL", label, extra);
  if (!ok) failures++;
};
async function post(path: string, fields: Record<string, string | string[] | Blob>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) fd.append(k, x);
  const res = await fetch(base + path, { method: "POST", body: fd, redirect: "manual", headers: { cookie, Origin: base } });
  return { status: res.status, location: res.headers.get("location"), text: await res.text() };
}
async function get(path: string) {
  const res = await fetch(base + path, { redirect: "manual", headers: { cookie } });
  return { status: res.status, location: res.headers.get("location"), res };
}
const idFrom = (loc: string | null, prefix: string) => loc?.match(new RegExp(`${prefix}/([0-9a-f-]{36})`))?.[1] ?? null;

const tag = `E2E-${Date.now()}`;
// 1. Kunde (keine Einwilligung → manuelle Aufgabe statt Versand)
const c = await post("/kunden/neu", { first_name: "Test", last_name: tag, street: "Teststr.", house_number: "1", postal_code: "10115", city: "Berlin", country: "Deutschland", preferred_contact_method: "email", is_active: "on" });
const customerId = idFrom(c.location, "/kunden");
check(c.status === 302 && !!customerId, "Kunde angelegt", `${c.status}`);

// Validierung
const bad = await post("/kunden/neu", { first_name: "", last_name: "" });
check(bad.status === 400, "Validierung leerer Kunde → 400");

// 2. Anlage mit Wartungsplan (letzte Wartung vor 11,5 Monaten → bald fällig)
const last = new Date(Date.now() - 350 * 864e5).toISOString().slice(0, 10);
const s = await post("/anlagen/neu", { customer_id: customerId!, system_name: "Gastherme", heating_type: "gas", manufacturer: "Viessmann", model: "Vitodens 200", is_active: "on", create_plan: "on", plan_interval_months: "12", plan_last_date: last });
const systemId = idFrom(s.location, "/anlagen");
check(s.status === 302 && !!systemId, "Anlage + Plan angelegt", `${s.status} ${s.text.slice(0, 200)}`);

// 3. Termin manuell, doppelt abgeschickt mit gleichem idempotency_key
const day = new Date(Date.now() + 9 * 864e5);
while ([0, 6].includes(day.getUTCDay())) day.setUTCDate(day.getUTCDate() + 1);
const date = day.toISOString().slice(0, 10);
const key = crypto.randomUUID();
const apptForm = { customer_id: customerId!, heating_system_id: systemId!, title: "Heizungswartung", date, start_time: "06:00", duration_minutes: "90", interval_months: "12", notify_customer: "on", idempotency_key: key, allow_conflict: "on" };
const [a1, a2] = await Promise.all([post("/termine/neu", apptForm), post("/termine/neu", apptForm)]);
const apptId = idFrom(a1.location, "/termine") ?? idFrom(a2.location, "/termine");
check(!!apptId, "Termin angelegt", `${a1.status}/${a2.status} ${a1.text.slice(0, 150)}`);
check(idFrom(a1.location, "/termine") === idFrom(a2.location, "/termine"), "Doppelt abgeschickt → derselbe Termin (idempotent)");

// Konfliktprüfung: gleicher Slot ohne allow_conflict
const conflict = await post("/termine/neu", { ...apptForm, idempotency_key: crypto.randomUUID(), allow_conflict: "" });
check(conflict.status === 400 && /konflikt/i.test(conflict.text), "Konflikt erkannt", `${conflict.status}`);

// Vergangenheit abgelehnt
const past = await post("/termine/neu", { ...apptForm, date: "2020-01-06", idempotency_key: crypto.randomUUID() });
check(past.status === 400, "Termin in der Vergangenheit abgelehnt");

const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } });
const { data: appt } = await admin.from("appointments").select("*").eq("id", apptId!).single();
check(!!appt?.confirmation_token_hash, "Bestätigungs-Token-Hash gesetzt");
check(!!appt?.maintenance_plan_id, "Termin mit Wartungsplan verknüpft");
const { data: tasks } = await admin.from("manual_tasks").select("id").eq("appointment_id", apptId!);
check((tasks?.length ?? 0) >= 1, "Ohne Einwilligung → manuelle Aufgabe statt Versand");
const { data: sentLogs } = await admin.from("notification_logs").select("id, status").eq("appointment_id", apptId!).eq("recipient_type", "customer");
check((sentLogs ?? []).length === 0, "Kein Versand an Kunden ohne Einwilligung");

// Detailseite
check((await get(`/termine/${apptId}`)).status === 200, "Termindetail lädt");

// 4. Verschieben
const later = new Date(day.getTime() + 864e5);
while ([0, 6].includes(later.getUTCDay())) later.setUTCDate(later.getUTCDate() + 1);
const rs = await post(`/termine/${apptId}`, { intent: "reschedule", date: later.toISOString().slice(0, 10), start_time: "06:30", duration_minutes: "90", allow_conflict: "on" });
const { data: moved } = await admin.from("appointments").select("starts_at").eq("id", apptId!).single();
check(rs.status === 200 && moved?.starts_at !== appt?.starts_at, "Termin verschoben", `${appt?.starts_at} → ${moved?.starts_at}`);

// 5. Öffentlicher Kundenlink: Verschiebungsanfrage ändert Termin NICHT
const { confirmationToken, readCoreEnv } = await import("../supabase/functions/_shared/config.ts");
const token = await confirmationToken(readCoreEnv((k) => process.env[k]), apptId!);
const { data: before } = await admin.from("appointments").select("starts_at").eq("id", apptId!).single();
const pub = await fetch(`${base}/t/${token}`);
check(pub.status === 200, "Öffentliche Terminseite lädt");
const fdPub = new FormData();
fdPub.append("response", "reschedule_requested");
fdPub.append("note", "Lieber nachmittags");
const pubPost = await fetch(`${base}/t/${token}`, { method: "POST", body: fdPub });
const { data: after } = await admin.from("appointments").select("starts_at, customer_response").eq("id", apptId!).single();
check(pubPost.status === 200 && after?.customer_response === "reschedule_requested", "Verschiebungsanfrage gespeichert");
check(after?.starts_at === before?.starts_at, "Termin durch Kundenanfrage unverändert");
check((await fetch(`${base}/t/ungueltiger-token-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`)).status === 404, "Ungültiger Link → 404");

// 6. Abschluss mit Checkliste, Material, Unterschrift, Foto, Folgewartung
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const today = new Date().toISOString().slice(0, 10);
const nextYear = new Date(Date.now() + 360 * 864e5).toISOString().slice(0, 10);
const done = await post(`/termine/${apptId}/abschliessen`, {
  performed_date: today,
  performed_time: "00:05",
  technician_name: "Test Techniker",
  work_description: "Brenner gereinigt, Abgaswerte gemessen – alles in Ordnung (äöüß €).",
  check_title: ["Brenner kontrolliert", "Filter gewechselt", "Eigener Punkt"],
  check_done: ["0", "2"],
  material_name: ["Brennerdüse"],
  material_qty: ["1 Stk."],
  signature: `data:image/png;base64,${png}`,
  photos: new Blob([Buffer.from(png, "base64")], { type: "image/png" }),
  followup: "yes",
  followup_date: nextYear,
  interval_months: "12",
});
const reportId = idFrom(done.location, "/protokolle");
check(done.status === 302 && !!reportId, "Wartung abgeschlossen", `${done.status} ${done.text.slice(0, 300)}`);
const { data: report } = await admin.from("maintenance_reports").select("*, maintenance_report_items(*)").eq("id", reportId!).single();
check(report?.maintenance_report_items?.length === 3 && report.maintenance_report_items.filter((i: { is_completed: boolean }) => i.is_completed).length === 2, "Checkliste gespeichert (2/3)");
check(!!report?.customer_signature_path, "Unterschrift gespeichert");
const { data: plan } = await admin.from("maintenance_plans").select("*").eq("heating_system_id", systemId!).single();
check(plan?.last_maintenance_date === today && plan?.next_due_date === nextYear, "Plan fortgeschrieben", `${plan?.last_maintenance_date} → ${plan?.next_due_date}`);
const { data: apptDone } = await admin.from("appointments").select("status").eq("id", apptId!).single();
check(apptDone?.status === "completed", "Termin abgeschlossen");
const { data: atts } = await admin.from("attachments").select("file_type").eq("report_id", reportId!);
check(!!atts?.some((a) => a.file_type === "pdf_report") && !!atts?.some((a) => a.file_type === "photo"), "PDF + Foto als Anhang");

// Zweiter Abschluss → kein Doppelprotokoll
const again = await get(`/termine/${apptId}/abschliessen`);
check(again.status === 302 && again.location?.includes(reportId!) === true, "Erneutes Abschließen leitet auf Protokoll um");

// 7. PDF
const pdf = await get(`/protokolle/${reportId}/pdf`);
const pdfBytes = new Uint8Array(await pdf.res.arrayBuffer());
check(pdf.status === 200 && new TextDecoder().decode(pdfBytes.slice(0, 5)) === "%PDF-", "PDF abrufbar", `${pdfBytes.length} Bytes`);
check((await get(`/protokolle/${reportId}`)).status === 200, "Protokollseite lädt");
check((await get(`/kunden/${customerId}`)).status === 200, "Kundenakte lädt");
check((await get(`/anlagen/${systemId}`)).status === 200, "Anlagenseite lädt");
check((await get(`/planung/plaene/${plan!.id}`)).status === 200, "Plan-Seite lädt");
check((await get(`/export?kunde=${customerId}`)).status === 200, "Kundenexport");

// 8. Automatik idempotent: zweimal laufen → keine Doppeltermine
const r1 = await post("/api/automation", {});
const r2 = await post("/api/automation", {});
check(r1.status === 200 && r2.status === 200, "Automatik läuft", `${r1.text.slice(0, 200)} | ${r2.text.slice(0, 120)}`);
const { data: open } = await admin.from("appointments").select("id").eq("heating_system_id", systemId!).neq("status", "cancelled").neq("status", "completed");
check((open?.length ?? 0) <= 1, "Keine doppelten offenen Termine", `${open?.length}`);

// 8b. Automatische Planung: zweite Anlage, fällig in ~25 Tagen (innerhalb 30 Tage Vorlauf)
const lastAuto = new Date(Date.now() - 340 * 864e5).toISOString().slice(0, 10);
const s2 = await post("/anlagen/neu", { customer_id: customerId!, system_name: "Wärmepumpe", heating_type: "heat_pump", is_active: "on", create_plan: "on", plan_interval_months: "12", plan_last_date: lastAuto });
const system2 = idFrom(s2.location, "/anlagen");
const [ra, rb] = await Promise.all([post("/api/automation", {}), post("/api/automation", {})]);
const ra2 = await post("/api/automation", {});
const { data: autoAppts } = await admin.from("appointments").select("id, is_automatic, starts_at, period_due_date").eq("heating_system_id", system2!).neq("status", "cancelled");
check(autoAppts?.length === 1 && autoAppts[0].is_automatic, "Automatik plant genau einen Termin (3 Läufe, 2 parallel)", `${autoAppts?.length} · ${ra.text.slice(0, 90)} | ${rb.text.slice(0, 60)} | ${ra2.text.slice(0, 60)}`);
if (autoAppts?.[0]) {
  const st = new Date(autoAppts[0].starts_at);
  const berlin = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", weekday: "short", hour: "2-digit", minute: "2-digit" }).format(st);
  check(!/Sa|So/.test(berlin), "Automatischer Termin an Werktag in Arbeitszeit", berlin);
}

// 9. RLS: zweiter Testbenutzer sieht den Kunden nicht
if (users[1]) {
  const other = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false } });
  await other.auth.signInWithPassword({ email: users[1].email, password: users[1].password });
  const { data: leak } = await other.from("customers").select("id").eq("id", customerId!);
  check((leak?.length ?? 0) === 0, "RLS: fremder Benutzer sieht Kunden nicht");
  const { data: leakFiles } = await other.storage.from("maintenance-files").list(report!.customer_signature_path.split("/").slice(0, 2).join("/"));
  check((leakFiles?.length ?? 0) === 0, "RLS: fremder Benutzer sieht Dateien nicht");
}

// 10. Aufräumen (DSGVO-Löschung über die App)
const del = await post(`/kunden/${customerId}`, { intent: "delete" });
const { data: gone } = await admin.from("customers").select("id").eq("id", customerId!);
const { data: leftFiles } = await admin.from("attachments").select("id").eq("customer_id", customerId!);
check(del.status === 302 && (gone?.length ?? 1) === 0 && (leftFiles?.length ?? 1) === 0, "Kunde inkl. Daten gelöscht");
await admin.from("manual_tasks").delete().is("customer_id", null).like("title", `%${tag}%`);

console.log(failures ? `\n${failures} Prüfung(en) fehlgeschlagen` : "\nAlle Prüfungen bestanden");
process.exit(failures ? 1 : 0);
