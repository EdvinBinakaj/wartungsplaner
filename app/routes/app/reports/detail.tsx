import { CheckCircle2, Circle, ClipboardList, FileDown, ImageIcon, Package, RefreshCw, Send } from "lucide-react";
import { data, Link, useFetcher } from "react-router";

import type { Route } from "./+types/detail";
import { customerLabel, systemShort } from "~/components/app/appointments";
import { FileSection } from "~/components/app/files";
import { Button, ButtonLink } from "~/components/ui/button";
import { Alert, Card, CardHeader, DescriptionList, PageHeader } from "~/components/ui/display";
import { ctx } from "~/lib/auth.server";
import { BUCKET, handleFileIntent, withSignedUrls, type AttachmentRow } from "~/lib/files.server";
import { generateReportPdf } from "~/lib/reports.server";
import { coreCtx } from "~/lib/supabase.server";
import { loadAppointmentBundle, notifyCustomer } from "../../../../supabase/functions/_shared/notifications.ts";
import { formatDateDE, formatDateTimeDE } from "../../../../supabase/functions/_shared/time.ts";

export const meta = () => [{ title: "Wartungsprotokoll · Wartungsmanager" }];

export async function loader({ params, context }: Route.LoaderArgs) {
  const { supabase } = ctx(context);
  const { data: r } = await supabase
    .from("maintenance_reports")
    .select("*, customers(id, first_name, last_name, company_name), heating_systems(id, system_name, heating_type, manufacturer, model), maintenance_report_items(id, title, description, is_completed, sort_order)")
    .eq("id", params.id)
    .maybeSingle();
  if (!r) throw data("Protokoll nicht gefunden.", { status: 404 });
  const { data: files } = await supabase.from("attachments").select("*").eq("report_id", params.id).neq("file_type", "pdf_report").order("created_at");
  let signatureUrl: string | null = null;
  if (r.customer_signature_path) {
    const s = await supabase.storage.from(BUCKET).createSignedUrl(r.customer_signature_path, 3600);
    signatureUrl = s.data?.signedUrl ?? null;
  }
  return { r, files: await withSignedUrls(supabase, (files ?? []) as AttachmentRow[]), signatureUrl };
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const { supabase, user } = ctx(context);
  const fd = await request.formData();
  const { data: r } = await supabase.from("maintenance_reports").select("id, appointment_id, customer_id, heating_system_id").eq("id", params.id).maybeSingle();
  if (!r) throw data("Protokoll nicht gefunden.", { status: 404 });
  const intent = fd.get("intent");
  if (intent === "regenerate") {
    const p = await generateReportPdf(supabase, user, r.id);
    return p.ok ? { ok: true, message: "PDF neu erstellt." } : { ok: false, message: p.error };
  }
  if (intent === "send") {
    const pdf = await generateReportPdf(supabase, user, r.id);
    if (!pdf.ok) return { ok: false, message: pdf.error };
    const core = coreCtx();
    const b = await loadAppointmentBundle(core.admin, r.appointment_id);
    const res = await notifyCustomer(core, b, "customer.maintenance_completed", `report-send:${r.id}:${Date.now()}`, {
      force: true,
      attachments: [{ filename: pdf.fileName, content: pdf.bytes }],
    });
    if (res.status === "sent") return { ok: true, message: "Bericht an den Kunden gesendet." };
    if (res.status === "manual") return { ok: false, message: `Kein Versand möglich: ${res.reason}. Aufgabe angelegt.` };
    return { ok: false, message: `Versand fehlgeschlagen: ${"reason" in res ? res.reason : res.error}` };
  }
  const f = await handleFileIntent(supabase, user, fd, { report_id: r.id, appointment_id: r.appointment_id, customer_id: r.customer_id, heating_system_id: r.heating_system_id });
  if (f) return f;
  throw data("Unbekannte Aktion", { status: 400 });
}

export default function ReportDetail({ loaderData: d }: Route.ComponentProps) {
  const r = d.r;
  const fetcher = useFetcher<{ ok: boolean; message: string }>();
  const items = [...(r.maintenance_report_items ?? [])].sort((a, b) => a.sort_order - b.sort_order);
  const materials = (r.materials_used ?? []) as Array<{ name: string; quantity: string }>;
  const busy = (i: string) => fetcher.state !== "idle" && fetcher.formData?.get("intent") === i;
  return (
    <>
      <PageHeader
        back={{ to: "/protokolle", label: "Protokolle" }}
        title={`Wartungsprotokoll vom ${formatDateDE(new Date(r.performed_at))}`}
        description={`${customerLabel(r.customers)} · ${systemShort(r.heating_systems)}`}
        actions={
          <>
            <ButtonLink to={`/protokolle/${r.id}/pdf`} reloadDocument target="_blank" variant="primary" icon={<FileDown className="size-4" />}>
              PDF öffnen
            </ButtonLink>
            <fetcher.Form method="post" className="flex gap-2">
              <Button type="submit" name="intent" value="send" icon={<Send className="size-4" />} loading={busy("send")}>
                An Kunden senden
              </Button>
              <Button type="submit" name="intent" value="regenerate" variant="ghost" icon={<RefreshCw className="size-4" />} loading={busy("regenerate")}>
                PDF neu erstellen
              </Button>
            </fetcher.Form>
          </>
        }
      />
      {fetcher.data && (
        <Alert type={fetcher.data.ok ? "success" : "error"} className="mb-4">
          {fetcher.data.message}
        </Alert>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card padded={false}>
            <CardHeader icon={ClipboardList} title="Durchführung" />
            <div className="px-5 py-2">
              <DescriptionList
                items={[
                  ["Durchgeführt", formatDateTimeDE(r.performed_at)],
                  ["Techniker", r.technician_name],
                  ["Arbeiten", r.work_description ? <span className="whitespace-pre-wrap">{r.work_description}</span> : null],
                  ["Mängel", r.detected_defects ? <span className="whitespace-pre-wrap text-amber-700">{r.detected_defects}</span> : "Keine"],
                  ["Bemerkungen", r.notes ? <span className="whitespace-pre-wrap">{r.notes}</span> : null],
                  ["Nächste Wartung", r.create_followup ? (r.next_maintenance_date ? formatDateDE(r.next_maintenance_date) : "gemäß Intervall") : "keine weitere Wartung"],
                  ["Termin", <Link key="t" to={`/termine/${r.appointment_id}`} className="text-blue-600 hover:underline">Zum Termin</Link>],
                ]}
              />
            </div>
          </Card>
          <Card padded={false}>
            <CardHeader icon={ImageIcon} title="Fotos" />
            <div className="p-5">
              <FileSection files={d.files} />
            </div>
          </Card>
        </div>
        <div className="space-y-6">
          <Card padded={false}>
            <CardHeader icon={CheckCircle2} title="Checkliste" description={`${items.filter((i) => i.is_completed).length} von ${items.length} erledigt`} />
            <ul className="divide-y divide-gray-100">
              {items.map((i) => (
                <li key={i.id} className="flex items-center gap-2 px-5 py-2 text-sm">
                  {i.is_completed ? <CheckCircle2 className="size-4 text-green-600" /> : <Circle className="size-4 text-gray-300" />}
                  <span className={i.is_completed ? "text-gray-900" : "text-gray-500"}>{i.title}</span>
                </li>
              ))}
            </ul>
          </Card>
          {materials.length > 0 && (
            <Card padded={false}>
              <CardHeader icon={Package} title="Material" />
              <ul className="divide-y divide-gray-100">
                {materials.map((m, i) => (
                  <li key={i} className="flex justify-between px-5 py-2 text-sm">
                    <span>{m.name}</span>
                    <span className="text-gray-500">{m.quantity}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {d.signatureUrl && (
            <Card>
              <p className="mb-2 text-sm font-medium text-gray-700">Unterschrift Kunde</p>
              <img src={d.signatureUrl} alt="Unterschrift des Kunden" className="max-h-32 rounded border border-gray-200 bg-white" />
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
