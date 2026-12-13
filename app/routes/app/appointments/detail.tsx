import {
  Ban,
  Bell,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  Flame,
  ImageIcon,
  MapPin,
  MessageSquareReply,
  Pencil,
  Phone,
  PlayCircle,
  RefreshCw,
  User,
  UserX,
} from "lucide-react";
import { useEffect, useState } from "react";
import { data, Link, useFetcher } from "react-router";

import type { Route } from "./+types/detail";
import { addressLabel, customerLabel, effectiveStatus, StatusBadge, systemShort } from "~/components/app/appointments";
import { FileSection } from "~/components/app/files";
import { Button, ButtonLink } from "~/components/ui/button";
import { Alert, Badge, Card, CardHeader, DescriptionList, EmptyState, PageHeader } from "~/components/ui/display";
import { Checkbox, SelectField, TextAreaField, TextField } from "~/components/ui/form";
import { ActionButton, ConfirmAction, Dialog } from "~/components/ui/interactive";
import {
  audit,
  cancelAppointment,
  rescheduleAppointment,
  setAppointmentStatus,
  updateAppointmentDetails,
} from "~/lib/appointments.server";
import { ctx } from "~/lib/auth.server";
import { handleFileIntent, withSignedUrls, type AttachmentRow } from "~/lib/files.server";
import { CALENDAR_SYNC, CHANNELS, CUSTOMER_RESPONSE, NOTIFICATION_STATUS } from "~/lib/labels";
import { coreCtx } from "~/lib/supabase.server";
import { afterAppointmentSaved } from "../../../../supabase/functions/_shared/automation.ts";
import { notifyCustomer, loadAppointmentBundle } from "../../../../supabase/functions/_shared/notifications.ts";
import { formatDateTimeDE, formatTimeDE, formatWeekdayDateDE, isISODate, isTime, zonedParts } from "../../../../supabase/functions/_shared/time.ts";

export const meta = () => [{ title: "Wartungstermin · Wartungsmanager" }];

type ActionResult = { ok: boolean; message: string; conflict?: boolean };

export async function loader({ params, context }: Route.LoaderArgs) {
  const { supabase } = ctx(context);
  const { data: a } = await supabase
    .from("appointments")
    .select("*, customers(*), heating_systems(*), maintenance_plans(id, plan_name, interval_months, next_due_date), employees(full_name)")
    .eq("id", params.id)
    .maybeSingle();
  if (!a) throw data("Termin nicht gefunden.", { status: 404 });
  const [logs, files, report, employees, google] = await Promise.all([
    supabase.from("notification_logs").select("id, channel, recipient_type, subject, status, error_message, created_at, sent_at, recipient").eq("appointment_id", params.id).order("created_at", { ascending: false }),
    supabase.from("attachments").select("*").eq("appointment_id", params.id).order("created_at", { ascending: false }),
    supabase.from("maintenance_reports").select("id").eq("appointment_id", params.id).maybeSingle(),
    supabase.from("employees").select("id, full_name").eq("is_active", true).order("full_name"),
    supabase.from("integrations").select("is_connected").eq("provider", "google_calendar").maybeSingle(),
  ]);
  const p = zonedParts(new Date(a.starts_at));
  return {
    a,
    logs: logs.data ?? [],
    files: await withSignedUrls(supabase, (files.data ?? []) as AttachmentRow[]),
    reportId: report.data?.id ?? null,
    employees: employees.data ?? [],
    googleConnected: !!google.data?.is_connected,
    date: p.date,
    time: p.time,
    duration: Math.round((Date.parse(a.ends_at) - Date.parse(a.starts_at)) / 60_000),
  };
}

export async function action({ request, params, context }: Route.ActionArgs): Promise<ActionResult> {
  const { supabase, user } = ctx(context);
  const fd = await request.formData();
  const intent = String(fd.get("intent"));
  const id = params.id;
  const { data: a } = await supabase.from("appointments").select("id, status, customer_id, heating_system_id, customer_response").eq("id", id).maybeSingle();
  if (!a) throw data("Termin nicht gefunden.", { status: 404 });

  switch (intent) {
    case "reschedule": {
      const date = String(fd.get("date"));
      const time = String(fd.get("start_time"));
      const duration = Number(fd.get("duration_minutes"));
      if (!isISODate(date) || !isTime(time) || !(duration >= 15 && duration <= 720)) return { ok: false, message: "Bitte gültiges Datum, Uhrzeit und Dauer angeben." };
      const r = await rescheduleAppointment(supabase, user, id, {
        date,
        start_time: time,
        duration_minutes: duration,
        allow_conflict: fd.get("allow_conflict") === "on",
        notify_customer: fd.get("notify_customer") === "on",
      });
      return r.ok ? { ok: true, message: "Termin verschoben." } : { ok: false, message: r.error, conflict: !!r.conflicts };
    }
    case "details": {
      const r = await updateAppointmentDetails(supabase, user, id, {
        title: String(fd.get("title") ?? "").trim().slice(0, 120) || "Heizungswartung",
        description: String(fd.get("description") ?? "").trim() || null,
        internal_notes: String(fd.get("internal_notes") ?? "").trim() || null,
        assigned_employee_id: String(fd.get("assigned_employee_id") ?? "") || null,
      });
      return r.ok ? { ok: true, message: "Gespeichert." } : { ok: false, message: r.error };
    }
    case "cancel": {
      const r = await cancelAppointment(supabase, user, id, String(fd.get("reason") ?? "").trim() || null, fd.get("notify_customer") === "on");
      return r.ok ? { ok: true, message: "Termin abgesagt." } : { ok: false, message: r.error };
    }
    case "status": {
      const status = String(fd.get("status"));
      if (!["confirmed", "in_progress", "customer_absent", "planned"].includes(status)) return { ok: false, message: "Ungültiger Status." };
      const r = await setAppointmentStatus(supabase, user, id, status as "confirmed");
      return r.ok ? { ok: true, message: "Status aktualisiert." } : { ok: false, message: r.error };
    }
    case "dismiss-response": {
      await supabase.from("appointments").update({ customer_response: null, customer_response_note: null, customer_response_at: null }).eq("id", id);
      await audit(supabase, user, "dismiss_response", "appointment", id, { customer_response: a.customer_response });
      return { ok: true, message: "Anfrage als erledigt markiert. Der Termin bleibt unverändert." };
    }
    case "accept-cancel": {
      const r = await cancelAppointment(supabase, user, id, "Absage durch Kunden", true);
      return r.ok ? { ok: true, message: "Absage bestätigt." } : { ok: false, message: r.error };
    }
    case "resync": {
      const r = await afterAppointmentSaved(coreCtx(), id, "changed", { notifyCustomer: false, notifyTechnician: false });
      return r.calendar === "failed"
        ? { ok: false, message: "Google-Synchronisierung fehlgeschlagen – Details unter Benachrichtigungen." }
        : { ok: true, message: r.calendar === "skipped" ? "Google Kalender ist nicht verbunden." : "Mit Google Kalender synchronisiert." };
    }
    case "notify": {
      const core = coreCtx();
      const b = await loadAppointmentBundle(core.admin, id);
      const r = await notifyCustomer(core, b, "customer.appointment_reminder", `manual-reminder:${id}:${Date.now()}`, { force: true });
      if (r.status === "sent") return { ok: true, message: "Erinnerung gesendet." };
      if (r.status === "manual") return { ok: false, message: `Kein Kanal mit Einwilligung (${r.reason}). Eine Aufgabe wurde angelegt.` };
      return { ok: false, message: `Versand fehlgeschlagen: ${"reason" in r ? r.reason : r.error}` };
    }
  }
  const fileResult = await handleFileIntent(supabase, user, fd, { appointment_id: id, customer_id: a.customer_id, heating_system_id: a.heating_system_id });
  if (fileResult) return fileResult;
  throw data("Unbekannte Aktion", { status: 400 });
}

function useResult() {
  const f = useFetcher<ActionResult>();
  return f;
}

export default function AppointmentDetail({ loaderData: d }: Route.ComponentProps) {
  const a = d.a;
  const status = effectiveStatus(a);
  const open = !["completed", "cancelled"].includes(a.status);
  const [dialog, setDialog] = useState<"reschedule" | "details" | null>(null);
  const reschedule = useResult();
  const details = useResult();
  const actions = useFetcher<ActionResult>();
  useEffect(() => {
    if (reschedule.state === "idle" && reschedule.data?.ok) setDialog(null);
  }, [reschedule.state, reschedule.data]);
  useEffect(() => {
    if (details.state === "idle" && details.data?.ok) setDialog(null);
  }, [details.state, details.data]);

  const c = a.customers;
  const sync = a.calendar_sync_status ? CALENDAR_SYNC[a.calendar_sync_status] : null;
  const response = a.customer_response ? CUSTOMER_RESPONSE[a.customer_response] : null;

  return (
    <>
      <PageHeader
        back={{ to: "/kalender", label: "Kalender" }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {a.title} <StatusBadge status={status} />
            {a.is_automatic && <Badge tone="blue">automatisch geplant</Badge>}
          </span>
        }
        description={`${formatWeekdayDateDE(a.starts_at)} · ${formatTimeDE(a.starts_at)}–${formatTimeDE(a.ends_at)} Uhr`}
        actions={
          open ? (
            <>
              <ButtonLink to={`/termine/${a.id}/abschliessen`} variant="success" icon={<ClipboardCheck className="size-4" />}>
                Wartung abschließen
              </ButtonLink>
              <Button icon={<CalendarClock className="size-4" />} onClick={() => setDialog("reschedule")}>
                Verschieben
              </Button>
              <ConfirmAction
                intent="cancel"
                label="Absagen"
                icon={<Ban className="size-4" />}
                title="Termin absagen?"
                description="Der Termin wird abgesagt und aus Google Kalender entfernt."
                confirmLabel="Termin absagen"
              >
                <div className="space-y-3">
                  <TextField label="Grund (optional)" name="reason" />
                  <Checkbox name="notify_customer" label="Kunden über die Absage informieren" defaultChecked />
                </div>
              </ConfirmAction>
            </>
          ) : d.reportId ? (
            <ButtonLink to={`/protokolle/${d.reportId}`} icon={<ClipboardCheck className="size-4" />}>
              Protokoll ansehen
            </ButtonLink>
          ) : null
        }
      />

      {actions.data && (
        <Alert type={actions.data.ok ? "success" : "error"} className="mb-4">
          {actions.data.message}
        </Alert>
      )}

      {response && a.customer_response !== "confirmed" && open && (
        <Alert
          type="warning"
          className="mb-6"
          title={`Kunde: ${response.label}`}
          action={
            <div className="flex flex-wrap gap-2">
              {a.customer_response === "reschedule_requested" && (
                <Button size="sm" onClick={() => setDialog("reschedule")}>
                  Neuen Termin festlegen
                </Button>
              )}
              {a.customer_response === "cancel_requested" && (
                <ActionButton intent="accept-cancel" variant="danger">
                  Absage bestätigen
                </ActionButton>
              )}
              <ActionButton intent="dismiss-response" variant="ghost">
                Ablehnen / erledigt
              </ActionButton>
            </div>
          }
        >
          <p>{a.customer_response_note ? `„${a.customer_response_note}“` : "Ohne Nachricht."}</p>
          <p className="mt-1 text-xs">
            Eingegangen am {formatDateTimeDE(a.customer_response_at)}. Der Termin wurde nicht automatisch geändert.
          </p>
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card padded={false}>
            <CardHeader
              icon={CalendarClock}
              title="Termin"
              action={
                open && (
                  <Button size="sm" variant="ghost" icon={<Pencil className="size-4" />} onClick={() => setDialog("details")}>
                    Bearbeiten
                  </Button>
                )
              }
            />
            <div className="px-5 py-2">
              <DescriptionList
                items={[
                  ["Datum", formatWeekdayDateDE(a.starts_at)],
                  ["Uhrzeit", `${formatTimeDE(a.starts_at)}–${formatTimeDE(a.ends_at)} Uhr (${d.duration} Min.)`],
                  ["Mitarbeiter", a.employees?.full_name ?? null],
                  ["Wartungsplan", a.maintenance_plans ? <Link to={`/planung/plaene/${a.maintenance_plans.id}`} className="text-blue-600 hover:underline">{a.maintenance_plans.plan_name}</Link> : null],
                  ["Beschreibung", a.description ? <span className="whitespace-pre-wrap">{a.description}</span> : null],
                  ["Interne Notizen", a.internal_notes ? <span className="whitespace-pre-wrap">{a.internal_notes}</span> : null],
                  ["Absagegrund", a.cancellation_reason],
                  ["Abgeschlossen", a.completed_at ? formatDateTimeDE(a.completed_at) : null],
                ]}
              />
            </div>
            {open && (
              <div className="flex flex-wrap gap-2 border-t border-gray-100 px-5 py-3">
                <span className="mr-1 self-center text-xs font-medium text-gray-500">Status:</span>
                {a.status !== "confirmed" && (
                  <ActionButton intent="status" fields={{ status: "confirmed" }} icon={<CheckCircle2 className="size-4" />}>
                    Bestätigt
                  </ActionButton>
                )}
                {a.status !== "in_progress" && (
                  <ActionButton intent="status" fields={{ status: "in_progress" }} icon={<PlayCircle className="size-4" />}>
                    In Bearbeitung
                  </ActionButton>
                )}
                {a.status !== "customer_absent" && (
                  <ActionButton intent="status" fields={{ status: "customer_absent" }} icon={<UserX className="size-4" />}>
                    Kunde nicht angetroffen
                  </ActionButton>
                )}
              </div>
            )}
          </Card>

          <Card padded={false}>
            <CardHeader
              icon={Bell}
              title="Benachrichtigungen"
              action={
                open && (
                  <actions.Form method="post">
                    <Button type="submit" name="intent" value="notify" size="sm" variant="ghost" loading={actions.state !== "idle" && actions.formData?.get("intent") === "notify"}>
                      Erinnerung senden
                    </Button>
                  </actions.Form>
                )
              }
            />
            {d.logs.length === 0 ? (
              <EmptyState compact icon={Bell} title="Noch keine Nachrichten zu diesem Termin" />
            ) : (
              <ul className="divide-y divide-gray-100">
                {d.logs.map((l) => (
                  <li key={l.id} className="flex flex-wrap items-start justify-between gap-2 px-5 py-3 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-gray-900">{l.subject}</p>
                      <p className="text-xs text-gray-500">
                        {l.recipient_type === "customer" ? "Kunde" : "Sie"} · {CHANNELS[l.channel as keyof typeof CHANNELS]} · {formatDateTimeDE(l.sent_at ?? l.created_at)}
                      </p>
                      {l.error_message && <p className="mt-1 text-xs text-red-600">{l.error_message}</p>}
                    </div>
                    <Badge tone={NOTIFICATION_STATUS[l.status]?.tone ?? "gray"}>{NOTIFICATION_STATUS[l.status]?.label ?? l.status}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card padded={false}>
            <CardHeader icon={ImageIcon} title="Fotos & Dokumente" />
            <div className="p-5">
              <FileSection files={d.files} />
            </div>
          </Card>
        </div>

        <div className="space-y-6">
          <Card padded={false}>
            <CardHeader icon={User} title="Kunde" />
            <div className="space-y-2 px-5 py-4 text-sm">
              <Link to={`/kunden/${c.id}`} className="font-medium text-gray-900 hover:text-blue-700">
                {customerLabel(c)}
              </Link>
              {addressLabel(c) && (
                <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addressLabel(c))}`} target="_blank" rel="noreferrer" className="flex items-start gap-2 text-gray-600 hover:text-blue-700">
                  <MapPin className="mt-0.5 size-4 shrink-0 text-gray-400" /> {addressLabel(c)}
                </a>
              )}
              {(c.mobile_phone || c.phone) && (
                <a href={`tel:${c.mobile_phone || c.phone}`} className="flex items-center gap-2 text-gray-600 hover:text-blue-700">
                  <Phone className="size-4 text-gray-400" /> {c.mobile_phone || c.phone}
                </a>
              )}
            </div>
          </Card>
          <Card padded={false}>
            <CardHeader icon={Flame} title="Anlage" />
            <div className="px-5 py-4 text-sm">
              <Link to={`/anlagen/${a.heating_systems?.id}`} className="font-medium text-gray-900 hover:text-blue-700">
                {systemShort(a.heating_systems)}
              </Link>
              {a.heating_systems?.location_description && <p className="text-gray-500">{a.heating_systems.location_description}</p>}
            </div>
          </Card>
          <Card padded={false}>
            <CardHeader icon={RefreshCw} title="Google Kalender" />
            <div className="space-y-3 px-5 py-4 text-sm">
              {!d.googleConnected ? (
                <p className="text-gray-500">
                  Nicht verbunden.{" "}
                  <Link to="/einstellungen/integrationen" className="text-blue-600 hover:underline">
                    Jetzt verbinden
                  </Link>
                </p>
              ) : (
                <>
                  <div className="flex items-center justify-between">
                    {sync ? <Badge tone={sync.tone}>{sync.label}</Badge> : <Badge>Noch nicht synchronisiert</Badge>}
                    {a.calendar_last_synced_at && <span className="text-xs text-gray-500">{formatDateTimeDE(a.calendar_last_synced_at)}</span>}
                  </div>
                  {a.calendar_last_error && <p className="text-xs text-red-600">{a.calendar_last_error}</p>}
                  <actions.Form method="post">
                    <Button type="submit" name="intent" value="resync" size="sm" variant="secondary" icon={<RefreshCw className="size-4" />} loading={actions.state !== "idle" && actions.formData?.get("intent") === "resync"}>
                      Erneut synchronisieren
                    </Button>
                  </actions.Form>
                </>
              )}
            </div>
          </Card>
          {response && (
            <Card padded={false}>
              <CardHeader icon={MessageSquareReply} title="Antwort des Kunden" />
              <div className="px-5 py-4 text-sm">
                <Badge tone={response.tone}>{response.label}</Badge>
                <p className="mt-2 text-xs text-gray-500">{formatDateTimeDE(a.customer_response_at)}</p>
              </div>
            </Card>
          )}
          <a href={`/kalender?ansicht=tag&datum=${d.date}`} className="flex items-center gap-1.5 text-sm text-blue-600 hover:underline">
            <ExternalLink className="size-4" /> Im Tageskalender anzeigen
          </a>
        </div>
      </div>

      <Dialog open={dialog === "reschedule"} onClose={() => setDialog(null)} title="Termin verschieben" description="Kalender und Kunde werden automatisch aktualisiert.">
        <reschedule.Form method="post" className="space-y-4">
          <input type="hidden" name="intent" value="reschedule" />
          {reschedule.data && !reschedule.data.ok && <Alert type="error">{reschedule.data.message}</Alert>}
          <div className="grid gap-4 sm:grid-cols-3">
            <TextField label="Datum" name="date" type="date" required defaultValue={d.date} />
            <TextField label="Startzeit" name="start_time" type="time" step={900} required defaultValue={d.time} />
            <TextField label="Dauer (Min.)" name="duration_minutes" type="number" min={15} max={720} step={15} defaultValue={String(d.duration)} />
          </div>
          <Checkbox name="notify_customer" label="Kunden über die Änderung informieren" defaultChecked />
          {reschedule.data?.conflict && <Checkbox name="allow_conflict" label="Trotz Konflikt verschieben" />}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDialog(null)}>
              Abbrechen
            </Button>
            <Button type="submit" loading={reschedule.state !== "idle"}>
              Verschieben
            </Button>
          </div>
        </reschedule.Form>
      </Dialog>

      <Dialog open={dialog === "details"} onClose={() => setDialog(null)} title="Termin bearbeiten">
        <details.Form method="post" className="space-y-4">
          <input type="hidden" name="intent" value="details" />
          {details.data && !details.data.ok && <Alert type="error">{details.data.message}</Alert>}
          <TextField label="Titel" name="title" required defaultValue={a.title} />
          {d.employees.length > 0 && (
            <SelectField
              label="Mitarbeiter"
              name="assigned_employee_id"
              placeholder="Nicht zugewiesen"
              defaultValue={a.assigned_employee_id ?? ""}
              options={d.employees.map((e) => ({ value: e.id, label: e.full_name }))}
            />
          )}
          <TextAreaField label="Beschreibung" name="description" defaultValue={a.description ?? ""} />
          <TextAreaField label="Interne Notizen" name="internal_notes" defaultValue={a.internal_notes ?? ""} />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDialog(null)}>
              Abbrechen
            </Button>
            <Button type="submit" loading={details.state !== "idle"}>
              Speichern
            </Button>
          </div>
        </details.Form>
      </Dialog>
    </>
  );
}
