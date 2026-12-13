import { CalendarDays, ClipboardList, FileText, Flame, History, ImageIcon, Pencil, Plus, Trash2 } from "lucide-react";
import { data, Form, Link, useNavigation } from "react-router";

import type { Route } from "./+types/detail";
import { AppointmentList, customerLabel } from "~/components/app/appointments";
import { FileSection } from "~/components/app/files";
import { Button, ButtonLink } from "~/components/ui/button";
import { Badge, Card, CardHeader, DescriptionList, EmptyState, PageHeader } from "~/components/ui/display";
import { SelectField, TextField } from "~/components/ui/form";
import { ConfirmAction } from "~/components/ui/interactive";
import { audit } from "~/lib/appointments.server";
import { ctx } from "~/lib/auth.server";
import { handleFileIntent, withSignedUrls, type AttachmentRow } from "~/lib/files.server";
import { dataWithFlash, redirectWithFlash } from "~/lib/flash.server";
import { HEATING_TYPES, INTERVAL_OPTIONS, intervalLabel, type HeatingType } from "~/lib/labels";
import { APPOINTMENT_LIST_SELECT } from "~/lib/queries.server";
import type { AppointmentListItem } from "~/lib/types";
import { addMonths, formatDateDE, isISODate, todayInTz } from "../../../../supabase/functions/_shared/time.ts";

export const meta = () => [{ title: "Heizungsanlage · Wartungsmanager" }];

export async function loader({ params, context }: Route.LoaderArgs) {
  const { supabase } = ctx(context);
  const { data: system } = await supabase
    .from("heating_systems")
    .select("*, customers(id, first_name, last_name, company_name, street, house_number, postal_code, city)")
    .eq("id", params.id)
    .maybeSingle();
  if (!system) throw data("Anlage nicht gefunden.", { status: 404 });
  const [plans, appts, reports, files, profile] = await Promise.all([
    supabase.from("maintenance_plans").select("*").eq("heating_system_id", params.id).order("created_at"),
    supabase.from("appointments").select(APPOINTMENT_LIST_SELECT).eq("heating_system_id", params.id).order("starts_at", { ascending: false }),
    supabase.from("maintenance_reports").select("id, performed_at, technician_name, detected_defects").eq("heating_system_id", params.id).order("performed_at", { ascending: false }),
    supabase.from("attachments").select("*").eq("heating_system_id", params.id).order("created_at", { ascending: false }),
    supabase.from("profiles").select("default_interval_months, default_lead_days").single(),
  ]);
  return {
    system,
    plans: plans.data ?? [],
    appointments: (appts.data ?? []) as unknown as AppointmentListItem[],
    reports: reports.data ?? [],
    files: await withSignedUrls(supabase, (files.data ?? []) as AttachmentRow[]),
    defaults: profile.data,
    today: todayInTz(),
  };
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const { supabase, user } = ctx(context);
  const fd = await request.formData();
  const intent = fd.get("intent");
  const { data: system } = await supabase.from("heating_systems").select("id, customer_id").eq("id", params.id).maybeSingle();
  if (!system) throw data("Anlage nicht gefunden.", { status: 404 });

  if (intent === "delete") {
    const { data: files } = await supabase.from("attachments").select("file_path").eq("heating_system_id", params.id);
    if (files?.length) await supabase.storage.from("maintenance-files").remove(files.map((f) => f.file_path));
    const { error } = await supabase.from("heating_systems").delete().eq("id", params.id);
    if (error) return dataWithFlash(request, { ok: false, message: error.message }, { type: "error", message: error.message });
    await audit(supabase, user, "delete", "heating_system", params.id);
    return redirectWithFlash(request, `/kunden/${system.customer_id}`, { type: "success", message: "Anlage gelöscht." });
  }

  if (intent === "create-plan") {
    const interval = Number(fd.get("interval_months")) || 12;
    const last = String(fd.get("last_date") ?? "");
    if (last && (!isISODate(last) || last > todayInTz())) {
      return dataWithFlash(request, { ok: false, message: "Ungültiges Datum." }, { type: "error", message: "Ungültiges Datum der letzten Wartung." });
    }
    const { data: profile } = await supabase.from("profiles").select("default_lead_days").eq("id", user.id).single();
    const { data: plan, error } = await supabase
      .from("maintenance_plans")
      .insert({
        user_id: user.id,
        customer_id: system.customer_id,
        heating_system_id: system.id,
        plan_name: interval === 12 ? "Jährliche Wartung" : `Wartung alle ${interval} Monate`,
        interval_months: interval,
        last_maintenance_date: last || null,
        next_due_date: last ? addMonths(last, interval) : todayInTz(),
        scheduling_lead_days: profile?.default_lead_days ?? 30,
      })
      .select("id")
      .single();
    if (error || !plan) return dataWithFlash(request, { ok: false, message: error?.message }, { type: "error", message: "Plan konnte nicht angelegt werden." });
    return redirectWithFlash(request, `/planung/plaene/${plan.id}`, { type: "success", message: "Wartungsplan angelegt." });
  }

  const fileResult = await handleFileIntent(supabase, user, fd, { heating_system_id: params.id, customer_id: system.customer_id });
  if (fileResult) return fileResult;
  throw data("Unbekannte Aktion", { status: 400 });
}

export default function SystemDetail({ loaderData: d }: Route.ComponentProps) {
  const s = d.system;
  const customer = s.customers as unknown as Parameters<typeof customerLabel>[0] & { id: string };
  const busy = useNavigation().state === "submitting";
  const upcoming = d.appointments.filter((a) => !["completed", "cancelled"].includes(a.status)).reverse();
  const past = d.appointments.filter((a) => ["completed", "cancelled"].includes(a.status));

  return (
    <>
      <PageHeader
        back={{ to: `/kunden/${customer.id}`, label: customerLabel(customer) }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {s.system_name || HEATING_TYPES[s.heating_type as HeatingType]}
            {!s.is_active && <Badge>inaktiv</Badge>}
          </span>
        }
        description={[HEATING_TYPES[s.heating_type as HeatingType], s.manufacturer, s.model].filter(Boolean).join(" · ")}
        actions={
          <>
            <ButtonLink to={`/termine/neu?kunde=${customer.id}&anlage=${s.id}`} variant="primary" icon={<Plus className="size-4" />}>
              Wartung planen
            </ButtonLink>
            <ButtonLink to={`/anlagen/${s.id}/bearbeiten`} icon={<Pencil className="size-4" />}>
              Bearbeiten
            </ButtonLink>
            <ConfirmAction
              intent="delete"
              label="Löschen"
              icon={<Trash2 className="size-4" />}
              title="Anlage löschen?"
              description="Die Anlage samt Wartungsplänen, Terminen, Protokollen und Fotos wird endgültig gelöscht."
              confirmLabel="Endgültig löschen"
            />
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card padded={false}>
            <CardHeader icon={ClipboardList} title="Wartungsplan" />
            {d.plans.length === 0 ? (
              <Form method="post" className="grid gap-4 p-5 sm:grid-cols-3 sm:items-end">
                <input type="hidden" name="intent" value="create-plan" />
                <SelectField
                  label="Intervall"
                  name="interval_months"
                  defaultValue={String(d.defaults?.default_interval_months ?? 12)}
                  options={INTERVAL_OPTIONS.map((o) => ({ value: String(o.value), label: o.label }))}
                />
                <TextField label="Letzte Wartung" name="last_date" type="date" max={d.today} />
                <Button type="submit" loading={busy}>
                  Plan anlegen
                </Button>
              </Form>
            ) : (
              <ul className="divide-y divide-gray-100">
                {d.plans.map((p) => (
                  <li key={p.id}>
                    <Link to={`/planung/plaene/${p.id}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 hover:bg-gray-50">
                      <div>
                        <p className="text-sm font-medium text-gray-900">
                          {p.plan_name} {!p.is_active && <Badge>inaktiv</Badge>}
                        </p>
                        <p className="text-xs text-gray-500">
                          {intervalLabel(p.interval_months)} · letzte Wartung {formatDateDE(p.last_maintenance_date)} ·{" "}
                          {p.auto_schedule ? "automatische Planung" : "manuelle Planung"}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className={`text-sm font-medium ${p.next_due_date < d.today ? "text-red-600" : "text-gray-900"}`}>fällig {formatDateDE(p.next_due_date)}</p>
                        {p.scheduling_status === "needs_manual" && <Badge tone="red">Terminplanung erforderlich</Badge>}
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card padded={false}>
            <CardHeader icon={CalendarDays} title="Anstehende Termine" />
            {upcoming.length ? <AppointmentList items={upcoming} /> : <EmptyState compact icon={CalendarDays} title="Keine anstehenden Termine" />}
          </Card>

          <Card padded={false}>
            <CardHeader icon={History} title="Wartungshistorie" />
            {past.length ? <AppointmentList items={past} /> : <EmptyState compact icon={History} title="Noch keine Wartungen" />}
            {d.reports.length > 0 && (
              <ul className="divide-y divide-gray-100 border-t border-gray-100">
                {d.reports.map((r) => (
                  <li key={r.id} className="flex items-center justify-between px-5 py-2.5 text-sm">
                    <Link to={`/protokolle/${r.id}`} className="flex items-center gap-2 hover:text-blue-700">
                      <FileText className="size-4 text-gray-400" /> Protokoll vom {formatDateDE(new Date(r.performed_at))}
                      {r.detected_defects && <Badge tone="amber">Mängel</Badge>}
                    </Link>
                    <a href={`/protokolle/${r.id}/pdf`} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">
                      PDF
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card padded={false}>
            <CardHeader icon={ImageIcon} title="Fotos & Dokumente der Anlage" />
            <div className="p-5">
              <FileSection files={d.files} />
            </div>
          </Card>
        </div>

        <Card padded={false} className="h-fit">
          <CardHeader icon={Flame} title="Anlagendaten" />
          <div className="px-5 py-2">
            <DescriptionList
              items={[
                ["Heizungsart", HEATING_TYPES[s.heating_type as HeatingType]],
                ["Hersteller", s.manufacturer],
                ["Modell", s.model],
                ["Seriennummer", s.serial_number],
                ["Leistung", s.rated_power_kw ? `${s.rated_power_kw} kW` : null],
                ["Installiert", s.installation_date ? formatDateDE(s.installation_date) : null],
                ["Inbetriebnahme", s.commissioning_date ? formatDateDE(s.commissioning_date) : null],
                [
                  "Garantie bis",
                  s.warranty_until ? (
                    <span className={s.warranty_until < d.today ? "text-gray-400" : ""}>
                      {formatDateDE(s.warranty_until)}
                      {s.warranty_until < d.today && " (abgelaufen)"}
                    </span>
                  ) : null,
                ],
                ["Standort", s.location_description],
                ["Notizen", s.notes ? <span className="whitespace-pre-wrap">{s.notes}</span> : null],
              ]}
            />
          </div>
        </Card>
      </div>
    </>
  );
}
