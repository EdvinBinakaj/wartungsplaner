// Wartungsabschluss: Protokoll speichern, Plan fortschreiben, PDF erzeugen,
// Folgewartung anlegen und Kunde (mit Einwilligung) informieren.
import type { SupabaseClient } from "@supabase/supabase-js";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

import { afterAppointmentSaved } from "../../supabase/functions/_shared/automation.ts";
import { customerAddress, customerName, loadAppointmentBundle, notifyCustomer, systemLabel } from "../../supabase/functions/_shared/notifications.ts";
import { addMonths, formatDateDE, formatDateTimeDE, todayInTz, zonedToUtc } from "../../supabase/functions/_shared/time.ts";
import { audit } from "./appointments.server";
import type { SessionUser } from "./context";
import { BUCKET, uploadAttachments } from "./files.server";
import { HEATING_TYPES, type HeatingType } from "./labels";
import { coreCtx } from "./supabase.server";

export type CompletionInput = {
  performed_date: string;
  performed_time: string;
  technician_name: string | null;
  work_description: string | null;
  detected_defects: string | null;
  notes: string | null;
  materials: Array<{ name: string; quantity: string }>;
  checklist: Array<{ title: string; is_completed: boolean; description: string | null }>;
  signature: string | null; // data:image/png;base64,...
  photos: File[];
  followup: "yes" | "no";
  followup_date: string | null;
  followup_time: string | null;
  interval_months: number;
  send_report: boolean;
};

export async function completeAppointment(
  supabase: SupabaseClient,
  user: SessionUser,
  appointmentId: string,
  input: CompletionInput,
): Promise<{ ok: true; reportId: string; notices: string[] } | { ok: false; error: string }> {
  const { data: appt } = await supabase.from("appointments").select("*").eq("id", appointmentId).maybeSingle();
  if (!appt) return { ok: false, error: "Termin nicht gefunden." };
  const { data: existingReport } = await supabase.from("maintenance_reports").select("id").eq("appointment_id", appointmentId).maybeSingle();
  if (appt.status === "completed" && existingReport) return { ok: true, reportId: existingReport.id, notices: ["Wartung war bereits abgeschlossen."] };
  if (appt.status === "cancelled") return { ok: false, error: "Abgesagte Termine können nicht abgeschlossen werden." };

  const performedAt = zonedToUtc(input.performed_date, input.performed_time);
  if (performedAt.getTime() > Date.now() + 15 * 60_000) return { ok: false, error: "Das Durchführungsdatum liegt in der Zukunft." };

  // 1. Unterschrift speichern
  let signaturePath: string | null = null;
  if (input.signature?.startsWith("data:image/png;base64,")) {
    const bytes = Buffer.from(input.signature.slice("data:image/png;base64,".length), "base64");
    if (bytes.length > 0 && bytes.length < 2_000_000) {
      signaturePath = `${user.id}/signatures/${appointmentId}-${Date.now()}.png`;
      const up = await supabase.storage.from(BUCKET).upload(signaturePath, bytes, { contentType: "image/png" });
      if (up.error) return { ok: false, error: `Unterschrift konnte nicht gespeichert werden: ${up.error.message}` };
    }
  }

  // 2. Protokoll (appointment_id ist eindeutig → kein Doppelprotokoll)
  const nextDate = input.followup === "yes" ? input.followup_date : null;
  const reportPayload = {
    user_id: user.id,
    appointment_id: appointmentId,
    customer_id: appt.customer_id,
    heating_system_id: appt.heating_system_id,
    performed_at: performedAt.toISOString(),
    technician_name: input.technician_name,
    work_description: input.work_description,
    detected_defects: input.detected_defects,
    notes: input.notes,
    materials_used: input.materials,
    next_maintenance_date: nextDate,
    create_followup: input.followup === "yes",
    ...(signaturePath ? { customer_signature_path: signaturePath } : {}),
  };
  const { data: report, error: reportError } = existingReport
    ? await supabase.from("maintenance_reports").update(reportPayload).eq("id", existingReport.id).select("id").single()
    : await supabase.from("maintenance_reports").insert(reportPayload).select("id").single();
  if (reportError || !report) return { ok: false, error: `Protokoll konnte nicht gespeichert werden: ${reportError?.message}` };

  await supabase.from("maintenance_report_items").delete().eq("report_id", report.id);
  if (input.checklist.length) {
    const { error } = await supabase.from("maintenance_report_items").insert(
      input.checklist.map((c, i) => ({ user_id: user.id, report_id: report.id, title: c.title, description: c.description, is_completed: c.is_completed, sort_order: i })),
    );
    if (error) return { ok: false, error: `Checkliste konnte nicht gespeichert werden: ${error.message}` };
  }

  // 3. Fotos
  const notices: string[] = [];
  const photos = input.photos.filter((f) => f.size > 0);
  if (photos.length) {
    const r = await uploadAttachments(supabase, user, photos, { report_id: report.id, appointment_id: appointmentId, customer_id: appt.customer_id, heating_system_id: appt.heating_system_id }, "Wartungsfoto");
    if (!r.ok) notices.push(`Fotos: ${r.error}`);
  }

  // 4. Termin abschließen
  const { error: statusError } = await supabase
    .from("appointments")
    .update({ status: "completed", completed_at: performedAt.toISOString() })
    .eq("id", appointmentId);
  if (statusError) return { ok: false, error: statusError.message };
  await audit(supabase, user, "complete", "appointment", appointmentId, { status: appt.status }, { report_id: report.id });

  // 5. Wartungsplan fortschreiben
  let planId: string | null = appt.maintenance_plan_id;
  if (!planId) {
    const { data: plan } = await supabase.from("maintenance_plans").select("id").eq("heating_system_id", appt.heating_system_id).eq("is_active", true).limit(1).maybeSingle();
    planId = plan?.id ?? null;
  }
  const performedDate = input.performed_date;
  const nextDue = nextDate ?? addMonths(performedDate, input.interval_months);
  if (planId) {
    await supabase
      .from("maintenance_plans")
      .update({
        last_maintenance_date: performedDate,
        next_due_date: nextDue,
        interval_months: input.interval_months,
        auto_schedule: input.followup === "yes" ? true : false,
        scheduling_status: "ok",
        scheduling_note: null,
        ...(input.followup === "no" ? { notes: "Keine weitere Wartung gewünscht." } : {}),
      })
      .eq("id", planId);
  } else if (input.followup === "yes") {
    const { data: created } = await supabase
      .from("maintenance_plans")
      .insert({
        user_id: user.id,
        customer_id: appt.customer_id,
        heating_system_id: appt.heating_system_id,
        plan_name: input.interval_months === 12 ? "Jährliche Wartung" : `Wartung alle ${input.interval_months} Monate`,
        interval_months: input.interval_months,
        last_maintenance_date: performedDate,
        next_due_date: nextDue,
      })
      .select("id")
      .single();
    planId = created?.id ?? null;
  }

  // 6. Folgetermin direkt anlegen, wenn Datum + Uhrzeit angegeben
  if (input.followup === "yes" && nextDate && input.followup_time && planId) {
    const start = zonedToUtc(nextDate, input.followup_time);
    const end = new Date(start.getTime() + (Date.parse(appt.ends_at) - Date.parse(appt.starts_at)));
    const { data: follow, error } = await supabase
      .from("appointments")
      .insert({
        user_id: user.id,
        customer_id: appt.customer_id,
        heating_system_id: appt.heating_system_id,
        maintenance_plan_id: planId,
        assigned_employee_id: appt.assigned_employee_id,
        title: appt.title,
        starts_at: start.toISOString(),
        ends_at: end.toISOString(),
        status: "planned",
        period_due_date: nextDue,
        idempotency_key: `followup:${appointmentId}`,
      })
      .select("id")
      .single();
    if (follow) {
      await afterAppointmentSaved(coreCtx(), follow.id, "followup", { notifyCustomer: true, notifyTechnician: false });
      notices.push(`Folgewartung am ${formatDateTimeDE(start)} angelegt.`);
    } else if (error?.code !== "23505") {
      notices.push(`Folgetermin konnte nicht angelegt werden: ${error?.message}`);
    }
  } else if (input.followup === "yes") {
    notices.push(`Nächste Wartung fällig am ${formatDateDE(nextDue)} – wird automatisch eingeplant.`);
  }

  // 7. PDF erzeugen
  const pdf = await generateReportPdf(supabase, user, report.id);
  if (!pdf.ok) notices.push(`PDF-Bericht: ${pdf.error}`);

  // 8. Kunde informieren (nur mit Einwilligung, Bericht als Anhang bei E-Mail)
  const core = coreCtx();
  const bundle = await loadAppointmentBundle(core.admin, appointmentId);
  const result = await notifyCustomer(core, bundle, "customer.maintenance_completed", `customer.maintenance_completed:${appointmentId}`, {
    extraVars: { naechster_termin: input.followup === "yes" ? formatDateDE(nextDue) : "nicht geplant" },
    attachments: input.send_report && pdf.ok ? [{ filename: pdf.fileName, content: pdf.bytes }] : undefined,
  });
  if (result.status === "failed") notices.push("Abschlussnachricht an den Kunden fehlgeschlagen (siehe Benachrichtigungen).");
  if (result.status === "manual") notices.push("Kunde muss manuell informiert werden (keine Einwilligung / kein Kanal).");
  if (result.status === "sent") notices.push("Kunde wurde informiert.");
  return { ok: true, reportId: report.id, notices };
}

// ---------- PDF ----------

const A4: [number, number] = [595.28, 841.89];
const M = 50;

/** pdf-lib-Standardschriften können nur WinAnsi – unbekannte Zeichen ersetzen. */
function safe(text: string) {
  return text.replace(/[^\x0A\x20-\x7E\xA0-\xFF€–—„“”‚‘’•…]/g, "?").replace(/\r/g, "");
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const para of safe(text).split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) > width && line) {
        lines.push(line);
        line = word;
      } else line = candidate;
    }
    lines.push(line);
  }
  return lines;
}

class Writer {
  page: PDFPage;
  y: number;
  constructor(
    private doc: PDFDocument,
    private font: PDFFont,
    private bold: PDFFont,
  ) {
    this.page = doc.addPage(A4);
    this.y = A4[1] - M;
  }
  ensure(h: number) {
    if (this.y - h < M + 20) {
      this.page = this.doc.addPage(A4);
      this.y = A4[1] - M;
    }
  }
  text(t: string, opts: { size?: number; bold?: boolean; color?: [number, number, number]; indent?: number } = {}) {
    const size = opts.size ?? 10;
    const f = opts.bold ? this.bold : this.font;
    for (const line of wrap(t, f, size, A4[0] - 2 * M - (opts.indent ?? 0))) {
      this.ensure(size + 4);
      this.page.drawText(line, { x: M + (opts.indent ?? 0), y: this.y - size, size, font: f, color: rgb(...(opts.color ?? [0.1, 0.1, 0.12])) });
      this.y -= size + 4;
    }
  }
  gap(h = 8) {
    this.y -= h;
  }
  heading(t: string) {
    this.gap(10);
    this.ensure(30);
    this.text(t, { size: 12, bold: true, color: [0.11, 0.3, 0.85] });
    this.page.drawLine({ start: { x: M, y: this.y }, end: { x: A4[0] - M, y: this.y }, thickness: 0.5, color: rgb(0.85, 0.87, 0.9) });
    this.gap(6);
  }
  row(label: string, value: string) {
    const size = 10;
    const lines = wrap(value || "–", this.font, size, A4[0] - 2 * M - 140);
    this.ensure(lines.length * (size + 4));
    this.page.drawText(safe(label), { x: M, y: this.y - size, size, font: this.bold, color: rgb(0.4, 0.42, 0.46) });
    for (const l of lines) {
      this.page.drawText(l, { x: M + 140, y: this.y - size, size, font: this.font, color: rgb(0.1, 0.1, 0.12) });
      this.y -= size + 4;
    }
  }
}

export async function generateReportPdf(
  supabase: SupabaseClient,
  user: SessionUser,
  reportId: string,
): Promise<{ ok: true; path: string; fileName: string; bytes: Uint8Array } | { ok: false; error: string }> {
  const { data: r } = await supabase
    .from("maintenance_reports")
    .select("*, customers(*), heating_systems(*), appointments(title, starts_at), maintenance_report_items(title, description, is_completed, sort_order)")
    .eq("id", reportId)
    .maybeSingle();
  if (!r) return { ok: false, error: "Protokoll nicht gefunden." };
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).single();

  const doc = await PDFDocument.create();
  doc.setTitle(`Wartungsprotokoll ${formatDateDE(new Date(r.performed_at))}`);
  doc.setLanguage("de-DE");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const w = new Writer(doc, font, bold);

  // Kopf: Logo + Firma
  if (profile?.logo_path) {
    const logo = await supabase.storage.from(BUCKET).download(profile.logo_path);
    if (logo.data) {
      try {
        const bytes = new Uint8Array(await logo.data.arrayBuffer());
        const img = profile.logo_path.toLowerCase().endsWith(".png") ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
        const s = img.scaleToFit(140, 50);
        w.page.drawImage(img, { x: A4[0] - M - s.width, y: w.y - s.height, width: s.width, height: s.height });
      } catch {
        /* Logo-Format nicht unterstützt – ohne Logo fortfahren */
      }
    }
  }
  w.text(profile?.company_name || profile?.full_name || "Heizungswartung", { size: 14, bold: true });
  w.text([profile?.address, [profile?.postal_code, profile?.city].filter(Boolean).join(" "), profile?.phone, profile?.email].filter(Boolean).join(" · "), { size: 9, color: [0.4, 0.42, 0.46] });
  w.gap(20);
  w.text("Wartungsprotokoll", { size: 20, bold: true });
  w.text(`Durchgeführt am ${formatDateTimeDE(r.performed_at)}`, { size: 10, color: [0.4, 0.42, 0.46] });

  const c = r.customers;
  const s = r.heating_systems;
  w.heading("Kunde");
  w.row("Name", customerName(c));
  if (c.customer_number) w.row("Kundennummer", c.customer_number);
  w.row("Adresse", customerAddress(c));

  w.heading("Heizungsanlage");
  w.row("Anlage", systemLabel(s));
  w.row("Heizungsart", HEATING_TYPES[s?.heating_type as HeatingType] ?? "–");
  if (s?.serial_number) w.row("Seriennummer", s.serial_number);
  if (s?.rated_power_kw) w.row("Leistung", `${s.rated_power_kw} kW`);
  if (s?.location_description) w.row("Standort", s.location_description);

  w.heading("Durchführung");
  w.row("Techniker", r.technician_name ?? "–");
  w.row("Durchgeführte Arbeiten", r.work_description ?? "–");
  w.row("Festgestellte Mängel", r.detected_defects ?? "Keine");
  if (r.notes) w.row("Bemerkungen", r.notes);

  const items = [...(r.maintenance_report_items ?? [])].sort((a, b) => a.sort_order - b.sort_order);
  if (items.length) {
    w.heading("Checkliste");
    for (const it of items) {
      w.text(`${it.is_completed ? "[x]" : "[  ]"}  ${it.title}${it.description ? ` – ${it.description}` : ""}`);
    }
  }
  const materials = (r.materials_used ?? []) as Array<{ name: string; quantity: string }>;
  if (materials.length) {
    w.heading("Verwendete Materialien");
    for (const m of materials) w.row(m.quantity || "–", m.name);
  }
  w.heading("Nächste Wartung");
  w.text(r.create_followup ? (r.next_maintenance_date ? `Geplant: ${formatDateDE(r.next_maintenance_date)}` : "Wird gemäß Wartungsintervall eingeplant.") : "Keine weitere Wartung vereinbart.");

  if (r.customer_signature_path) {
    const sig = await supabase.storage.from(BUCKET).download(r.customer_signature_path);
    if (sig.data) {
      const img = await doc.embedPng(new Uint8Array(await sig.data.arrayBuffer()));
      const sc = img.scaleToFit(200, 80);
      w.heading("Unterschrift Kunde");
      w.ensure(sc.height + 20);
      w.page.drawImage(img, { x: M, y: w.y - sc.height, width: sc.width, height: sc.height });
      w.y -= sc.height + 4;
      w.text(`${customerName(c)}, ${formatDateDE(new Date(r.performed_at))}`, { size: 9, color: [0.4, 0.42, 0.46] });
    }
  }

  const pages = doc.getPages();
  pages.forEach((p, i) =>
    p.drawText(`Seite ${i + 1} von ${pages.length} · erstellt am ${formatDateDE(todayInTz())}`, { x: M, y: 25, size: 8, font, color: rgb(0.55, 0.57, 0.6) }),
  );
  const bytes = await doc.save();

  const dateStr = todayInTz();
  const fileName = `Wartungsprotokoll_${(c.last_name || "Kunde").replace(/[^\wÄÖÜäöüß-]/g, "_")}_${r.performed_at.slice(0, 10)}.pdf`;
  const path = `${user.id}/reports/${reportId}.pdf`;
  const up = await supabase.storage.from(BUCKET).upload(path, bytes, { contentType: "application/pdf", upsert: true });
  if (up.error) return { ok: false, error: up.error.message };
  const { data: existing } = await supabase.from("attachments").select("id").eq("report_id", reportId).eq("file_type", "pdf_report").maybeSingle();
  if (existing) {
    await supabase.from("attachments").update({ file_size_bytes: bytes.length, file_name: fileName, description: `Erstellt ${dateStr}` }).eq("id", existing.id);
  } else {
    await supabase.from("attachments").insert({
      user_id: user.id,
      report_id: reportId,
      appointment_id: r.appointment_id,
      customer_id: r.customer_id,
      heating_system_id: r.heating_system_id,
      file_type: "pdf_report",
      file_name: fileName,
      file_path: path,
      mime_type: "application/pdf",
      file_size_bytes: bytes.length,
      description: "Wartungsprotokoll",
    });
  }
  return { ok: true, path, fileName, bytes };
}
