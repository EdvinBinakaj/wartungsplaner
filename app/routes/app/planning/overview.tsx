import { AlertTriangle, Bot, CalendarPlus, ClipboardList, MessageSquareReply, Play } from "lucide-react";
import { Link, useFetcher } from "react-router";

import type { Route } from "./+types/overview";
import { AppointmentList, customerLabel, systemShort } from "~/components/app/appointments";
import { Button, ButtonLink } from "~/components/ui/button";
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader } from "~/components/ui/display";
import { FilterPills } from "~/components/ui/interactive";
import { TBody, Td, THead, Table, Th } from "~/components/ui/table";
import { ctx } from "~/lib/auth.server";
import { intervalLabel } from "~/lib/labels";
import { APPOINTMENT_LIST_SELECT } from "~/lib/queries.server";
import type { AppointmentListItem } from "~/lib/types";
import { daysBetween, formatDateDE, formatDateTimeDE, todayInTz } from "../../../../supabase/functions/_shared/time.ts";

export const meta = () => [{ title: "Wartungsplanung · Wartungsmanager" }];

const OPEN = ["planned", "confirmed", "in_progress", "rescheduled", "overdue"];

export async function loader({ request, context }: Route.LoaderArgs) {
  const { supabase } = ctx(context);
  const filter = new URL(request.url).searchParams.get("filter") ?? "";
  const today = todayInTz();
  const [plans, openAppts, responses, auto, runs, profile] = await Promise.all([
    supabase
      .from("maintenance_plans")
      .select("*, customers(id, first_name, last_name, company_name, city, is_active), heating_systems(id, system_name, heating_type, manufacturer, model, is_active)")
      .order("next_due_date"),
    supabase.from("appointments").select("id, maintenance_plan_id, starts_at, status").in("status", OPEN).not("maintenance_plan_id", "is", null),
    supabase
      .from("appointments")
      .select(APPOINTMENT_LIST_SELECT + ", customer_response_note, customer_response_at")
      .in("customer_response", ["reschedule_requested", "cancel_requested"])
      .in("status", ["planned", "confirmed", "rescheduled"])
      .order("customer_response_at", { ascending: false }),
    supabase.from("appointments").select(APPOINTMENT_LIST_SELECT).eq("is_automatic", true).in("status", OPEN).order("starts_at").limit(50),
    supabase.from("automation_runs").select("*").order("started_at", { ascending: false }).limit(5),
    supabase.from("profiles").select("auto_schedule_enabled, default_lead_days").single(),
  ]);

  const apptByPlan = new Map<string, { id: string; starts_at: string }>();
  for (const a of openAppts.data ?? []) {
    const prev = apptByPlan.get(a.maintenance_plan_id!);
    if (!prev || a.starts_at < prev.starts_at) apptByPlan.set(a.maintenance_plan_id!, a);
  }
  const rows = (plans.data ?? []).map((p) => {
    const appt = apptByPlan.get(p.id) ?? null;
    const days = daysBetween(today, p.next_due_date);
    const active = p.is_active && p.customers?.is_active && p.heating_systems?.is_active;
    const state: "geplant" | "manuell" | "ueberfaellig" | "offen" | "spaeter" | "inaktiv" = !active
      ? "inaktiv"
      : appt
        ? "geplant"
        : p.scheduling_status === "needs_manual"
          ? "manuell"
          : days < 0
            ? "ueberfaellig"
            : days <= p.scheduling_lead_days
              ? "offen"
              : "spaeter";
    return { ...p, appointment: appt, days, state: state as keyof typeof STATE_BADGE };
  });

  const filtered =
    filter === "manuell" ? rows.filter((r) => r.state === "manuell")
    : filter === "ueberfaellig" ? rows.filter((r) => r.state === "ueberfaellig" || (r.state === "manuell" && r.days < 0))
    : filter === "offen" ? rows.filter((r) => r.state === "offen")
    : filter === "geplant" ? rows.filter((r) => r.state === "geplant")
    : rows;

  return {
    filter,
    rows: filtered,
    counts: {
      manuell: rows.filter((r) => r.state === "manuell").length,
      ueberfaellig: rows.filter((r) => r.state === "ueberfaellig").length,
      offen: rows.filter((r) => r.state === "offen").length,
    },
    responses: (responses.data ?? []) as unknown as (AppointmentListItem & { customer_response_note: string | null })[],
    auto: (auto.data ?? []) as unknown as AppointmentListItem[],
    runs: runs.data ?? [],
    autoEnabled: profile.data?.auto_schedule_enabled ?? true,
  };
}

const STATE_BADGE = {
  geplant: { tone: "green", label: "Termin geplant" },
  manuell: { tone: "red", label: "Terminplanung erforderlich" },
  ueberfaellig: { tone: "red", label: "Überfällig" },
  offen: { tone: "amber", label: "Noch nicht eingeplant" },
  spaeter: { tone: "gray", label: "Noch nicht fällig" },
  inaktiv: { tone: "gray", label: "Inaktiv" },
} as const;

export default function Planning({ loaderData: d }: Route.ComponentProps) {
  const automation = useFetcher<{ ok: boolean; message: string }>();
  return (
    <>
      <PageHeader
        title="Wartungsplanung"
        description="Wartungspläne, fällige Wartungen und automatische Terminplanung"
        actions={
          <>
            <automation.Form method="post" action="/api/automation">
              <Button type="submit" variant="secondary" icon={<Play className="size-4" />} loading={automation.state !== "idle"}>
                Automatik jetzt ausführen
              </Button>
            </automation.Form>
            <ButtonLink to="/termine/neu" variant="primary" icon={<CalendarPlus className="size-4" />}>
              Neue Wartung
            </ButtonLink>
          </>
        }
      />
      {automation.data && (
        <Alert type={automation.data.ok ? "success" : "error"} className="mb-6">
          {automation.data.message}
        </Alert>
      )}
      {!d.autoEnabled && (
        <Alert type="warning" className="mb-6" title="Automatische Planung ist deaktiviert" action={<ButtonLink to="/einstellungen/wartung" size="sm">Einstellungen</ButtonLink>}>
          Fällige Wartungen werden erkannt, aber nicht automatisch eingeplant.
        </Alert>
      )}

      {d.responses.length > 0 && (
        <Card padded={false} className="mb-6 border-amber-200">
          <CardHeader icon={MessageSquareReply} title="Antworten von Kunden" description="Verschiebungs- oder Absageanfragen – der Termin bleibt bis zu Ihrer Bestätigung unverändert." />
          <AppointmentList items={d.responses} />
        </Card>
      )}

      <Card padded={false}>
        <div className="flex flex-col gap-3 border-b border-gray-100 p-4 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <ClipboardList className="size-5 text-gray-400" /> Wartungspläne
          </h2>
          <FilterPills
            param="filter"
            options={[
              { value: "", label: "Alle" },
              { value: "manuell", label: `Terminplanung erforderlich (${d.counts.manuell})` },
              { value: "ueberfaellig", label: `Überfällig (${d.counts.ueberfaellig})` },
              { value: "offen", label: `Noch nicht eingeplant (${d.counts.offen})` },
              { value: "geplant", label: "Geplant" },
            ]}
          />
        </div>
        {d.rows.length === 0 ? (
          <EmptyState icon={ClipboardList} title="Keine Wartungspläne in dieser Ansicht" description="Wartungspläne entstehen beim Anlegen einer Heizungsanlage oder eines Termins." />
        ) : (
          <Table>
            <THead>
              <Th>Kunde / Anlage</Th>
              <Th className="hidden md:table-cell">Intervall</Th>
              <Th>Fällig</Th>
              <Th className="hidden sm:table-cell">Status</Th>
              <Th />
            </THead>
            <TBody>
              {d.rows.map((r) => (
                <tr key={r.id} className="hover:bg-gray-50">
                  <Td>
                    <Link to={`/planung/plaene/${r.id}`} className="font-medium text-gray-900 hover:text-blue-700">
                      {customerLabel(r.customers)}
                    </Link>
                    <div className="text-xs text-gray-500">
                      {systemShort(r.heating_systems)} · {r.plan_name}
                    </div>
                    {r.state === "manuell" && r.scheduling_note && <div className="mt-1 text-xs text-red-600">{r.scheduling_note}</div>}
                    <div className="mt-1 sm:hidden">
                      <Badge tone={STATE_BADGE[r.state as keyof typeof STATE_BADGE].tone}>{STATE_BADGE[r.state as keyof typeof STATE_BADGE].label}</Badge>
                    </div>
                  </Td>
                  <Td className="hidden text-gray-600 md:table-cell">
                    {intervalLabel(r.interval_months)}
                    {r.auto_schedule && (
                      <span title="Automatische Planung">
                        <Bot className="ml-1.5 inline size-3.5 text-blue-500" />
                      </span>
                    )}
                  </Td>
                  <Td>
                    <span className={r.days < 0 && r.state !== "geplant" ? "font-medium text-red-600" : ""}>{formatDateDE(r.next_due_date)}</span>
                    {r.appointment && (
                      <Link to={`/termine/${r.appointment.id}`} className="block text-xs text-blue-600 hover:underline">
                        Termin {formatDateTimeDE(r.appointment.starts_at)}
                      </Link>
                    )}
                  </Td>
                  <Td className="hidden sm:table-cell">
                    <Badge tone={STATE_BADGE[r.state as keyof typeof STATE_BADGE].tone}>{STATE_BADGE[r.state as keyof typeof STATE_BADGE].label}</Badge>
                  </Td>
                  <Td className="text-right">
                    {!r.appointment && r.state !== "inaktiv" && (
                      <ButtonLink to={`/termine/neu?plan=${r.id}`} size="sm" variant={r.state === "manuell" || r.state === "ueberfaellig" ? "primary" : "secondary"}>
                        Termin planen
                      </ButtonLink>
                    )}
                  </Td>
                </tr>
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card padded={false}>
          <CardHeader icon={Bot} title="Automatisch geplante Termine" />
          {d.auto.length ? <AppointmentList items={d.auto} compact /> : <EmptyState compact icon={Bot} title="Noch keine automatisch geplanten Termine" />}
        </Card>
        <Card padded={false}>
          <CardHeader icon={AlertTriangle} title="Letzte Automatik-Läufe" />
          {d.runs.length === 0 ? (
            <EmptyState compact icon={Play} title="Noch kein Lauf" description="Die Automatik läuft per Zeitplan im Backend oder manuell über „Automatik jetzt ausführen“." />
          ) : (
            <ul className="divide-y divide-gray-100">
              {d.runs.map((run) => (
                <li key={run.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
                  <span className="text-gray-700">
                    {formatDateTimeDE(run.started_at)} <span className="text-xs text-gray-400">({run.trigger === "cron" ? "Zeitplan" : "manuell"})</span>
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    <Badge tone="blue">{run.plans_checked} geprüft</Badge>
                    <Badge tone="green">{run.appointments_created} geplant</Badge>
                    {run.needs_manual > 0 && <Badge tone="amber">{run.needs_manual} manuell</Badge>}
                    {run.errors > 0 && <Badge tone="red">{run.errors} Fehler</Badge>}
                    {!run.finished_at && <Badge tone="gray">läuft / abgebrochen</Badge>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
