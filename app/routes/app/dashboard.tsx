import {
  AlertTriangle,
  Bot,
  CalendarClock,
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  ClipboardList,
  FileText,
  Flame,
  MailWarning,
  Play,
  Plus,
  UserPlus,
  Users,
  Wrench,
} from "lucide-react";
import { Link, useFetcher } from "react-router";

import type { Route } from "./+types/dashboard";
import { addressLabel, AppointmentList, customerLabel, systemShort } from "~/components/app/appointments";
import { Button, ButtonLink } from "~/components/ui/button";
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader, StatCard } from "~/components/ui/display";
import { ctx } from "~/lib/auth.server";
import { CHANNELS } from "~/lib/labels";
import { APPOINTMENT_LIST_SELECT, dayRange, type AppointmentListItem } from "~/lib/queries.server";
import { addDays, daysBetween, formatDateDE, formatDateTimeDE } from "../../../supabase/functions/_shared/time.ts";

export const meta = () => [{ title: "Dashboard · Wartungsmanager" }];

const OPEN = ["planned", "confirmed", "in_progress", "rescheduled", "overdue"];

export async function loader({ context }: Route.LoaderArgs) {
  const { supabase } = ctx(context);
  const now = new Date();
  const r = dayRange();
  const yearStart = `${r.today.slice(0, 4)}-01-01T00:00:00Z`;
  const count = { count: "exact" as const, head: true };

  const [
    today,
    next7,
    nextMonth,
    overdueAppts,
    completed,
    customers,
    systems,
    upcoming,
    overdueList,
    plans,
    futurePlanAppts,
    autoPlanned,
    failedNotifications,
    lastRun,
    profile,
  ] = await Promise.all([
    supabase.from("appointments").select("id", count).in("status", OPEN).gte("starts_at", r.startOfToday.toISOString()).lt("starts_at", r.startOfTomorrow.toISOString()),
    supabase.from("appointments").select("id", count).in("status", OPEN).gte("starts_at", now.toISOString()).lt("starts_at", r.in7Days.toISOString()),
    supabase.from("appointments").select("id", count).in("status", OPEN).gte("starts_at", now.toISOString()).lt("starts_at", r.in30Days.toISOString()),
    supabase.from("appointments").select("id", count).in("status", ["planned", "confirmed", "rescheduled", "overdue"]).lt("ends_at", now.toISOString()),
    supabase.from("appointments").select("id", count).eq("status", "completed").gte("completed_at", yearStart),
    supabase.from("customers").select("id", count).eq("is_active", true),
    supabase.from("heating_systems").select("id", count).eq("is_active", true),
    supabase.from("appointments").select(APPOINTMENT_LIST_SELECT).in("status", ["planned", "confirmed", "in_progress", "rescheduled"]).gte("ends_at", now.toISOString()).order("starts_at").limit(8),
    supabase.from("appointments").select(APPOINTMENT_LIST_SELECT).in("status", ["planned", "confirmed", "rescheduled", "overdue"]).lt("ends_at", now.toISOString()).order("starts_at").limit(10),
    supabase
      .from("maintenance_plans")
      .select("id, plan_name, next_due_date, auto_schedule, scheduling_status, scheduling_note, scheduling_lead_days, customers(id, first_name, last_name, company_name, street, house_number, postal_code, city, is_active), heating_systems(id, system_name, heating_type, manufacturer, model, is_active)")
      .eq("is_active", true)
      .lte("next_due_date", addDays(r.today, 60))
      .order("next_due_date"),
    supabase.from("appointments").select("maintenance_plan_id").in("status", OPEN).not("maintenance_plan_id", "is", null),
    supabase.from("appointments").select(APPOINTMENT_LIST_SELECT).eq("is_automatic", true).in("status", ["planned", "confirmed", "rescheduled"]).gte("starts_at", now.toISOString()).order("created_at", { ascending: false }).limit(5),
    supabase.from("notification_logs").select("id, channel, recipient, subject, error_message, created_at, customers(first_name, last_name, company_name)").eq("status", "failed").order("created_at", { ascending: false }).limit(5),
    supabase.from("automation_runs").select("finished_at, started_at, appointments_created, needs_manual, errors").order("started_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("profiles").select("auto_schedule_enabled, company_name, full_name").single(),
  ]);

  const planned = new Set((futurePlanAppts.data ?? []).map((a) => a.maintenance_plan_id));
  type PlanRow = NonNullable<typeof plans.data>[number];
  const activePlans = (plans.data ?? []).filter(
    (p: PlanRow) => (p.customers as unknown as { is_active: boolean } | null)?.is_active && (p.heating_systems as unknown as { is_active: boolean } | null)?.is_active,
  );
  const unscheduled = activePlans.filter((p) => !planned.has(p.id));

  return {
    today: r.today,
    stats: {
      today: today.count ?? 0,
      next7: next7.count ?? 0,
      nextMonth: nextMonth.count ?? 0,
      overdue: (overdueAppts.count ?? 0) + unscheduled.filter((p) => p.next_due_date < r.today).length,
      completed: completed.count ?? 0,
      customers: customers.count ?? 0,
      systems: systems.count ?? 0,
    },
    upcoming: (upcoming.data ?? []) as unknown as AppointmentListItem[],
    overdueAppointments: (overdueList.data ?? []) as unknown as AppointmentListItem[],
    overduePlans: unscheduled.filter((p) => p.next_due_date < r.today),
    needsManual: unscheduled.filter((p) => p.scheduling_status === "needs_manual"),
    notScheduled: unscheduled.filter((p) => p.next_due_date >= r.today && p.scheduling_status !== "needs_manual"),
    autoPlanned: (autoPlanned.data ?? []) as unknown as AppointmentListItem[],
    failedNotifications: failedNotifications.data ?? [],
    lastRun: lastRun.data,
    autoEnabled: profile.data?.auto_schedule_enabled ?? true,
    greeting: profile.data?.full_name?.split(" ")[0] ?? "",
  };
}

type PlanItem = Route.ComponentProps["loaderData"]["notScheduled"][number];

export default function Dashboard({ loaderData: d }: Route.ComponentProps) {
  const automation = useFetcher<{ ok: boolean; message: string }>();
  const running = automation.state !== "idle";
  const isEmpty = d.stats.customers === 0;

  return (
    <>
      <PageHeader
        title={d.greeting ? `Guten Tag, ${d.greeting}` : "Dashboard"}
        description={new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Berlin" }).format(new Date())}
        actions={
          <automation.Form method="post" action="/api/automation">
            <Button type="submit" variant="secondary" icon={<Play className="size-4" />} loading={running}>
              Wartungen jetzt prüfen
            </Button>
          </automation.Form>
        }
      />

      {automation.data && (
        <Alert type={automation.data.ok ? "success" : "error"} className="mb-6">
          {automation.data.message}
        </Alert>
      )}

      {isEmpty && (
        <Card className="mb-6">
          <EmptyState
            icon={Wrench}
            title="Willkommen im Wartungsmanager"
            description="Legen Sie Ihren ersten Kunden mit Heizungsanlage an. Danach erkennt das System fällige Wartungen automatisch und plant Termine ein."
            action={
              <ButtonLink to="/kunden/neu" variant="primary" icon={<UserPlus className="size-4" />}>
                Ersten Kunden anlegen
              </ButtonLink>
            }
          />
        </Card>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
        <StatCard label="Heute" value={d.stats.today} icon={CalendarClock} tone="blue" to="/kalender?ansicht=tag" />
        <StatCard label="Nächste 7 Tage" value={d.stats.next7} icon={CalendarDays} tone="indigo" to="/kalender?ansicht=woche" />
        <StatCard label="Nächster Monat" value={d.stats.nextMonth} icon={CalendarRange} tone="violet" to="/kalender?ansicht=monat" />
        <StatCard label="Überfällig" value={d.stats.overdue} icon={AlertTriangle} tone="red" to="/planung?filter=ueberfaellig" />
        <StatCard label="Abgeschlossen" value={d.stats.completed} icon={CheckCircle2} tone="green" to="/protokolle" hint="seit Jahresbeginn" />
        <StatCard label="Kunden" value={d.stats.customers} icon={Users} to="/kunden" />
        <StatCard label="Anlagen" value={d.stats.systems} icon={Flame} to="/anlagen" />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          {(d.overdueAppointments.length > 0 || d.overduePlans.length > 0) && (
            <Card padded={false} className="border-red-200">
              <CardHeader
                icon={AlertTriangle}
                title={<span className="text-red-700">Überfällige Wartungen</span>}
                description="Termin überschritten oder Wartung fällig ohne Termin"
              />
              {d.overdueAppointments.length > 0 && <AppointmentList items={d.overdueAppointments} compact />}
              {d.overduePlans.length > 0 && <PlanList plans={d.overduePlans} today={d.today} tone="red" />}
            </Card>
          )}

          <Card padded={false}>
            <CardHeader
              icon={CalendarDays}
              title="Anstehende Wartungen"
              action={<ButtonLink to="/kalender" size="sm" variant="ghost">Kalender</ButtonLink>}
            />
            {d.upcoming.length ? (
              <AppointmentList items={d.upcoming} />
            ) : (
              <EmptyState
                compact
                icon={CalendarDays}
                title="Keine anstehenden Termine"
                action={<ButtonLink to="/termine/neu" size="sm" icon={<Plus className="size-4" />}>Wartung planen</ButtonLink>}
              />
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card padded={false}>
            <CardHeader
              icon={Bot}
              title="Automatisches Wartungsmanagement"
              description={
                d.autoEnabled
                  ? d.lastRun
                    ? `Letzte Prüfung: ${formatDateTimeDE(d.lastRun.finished_at ?? d.lastRun.started_at)}`
                    : "Noch keine automatische Prüfung gelaufen"
                  : "Automatische Planung ist deaktiviert"
              }
            />
            <div className="divide-y divide-gray-100">
              <AutoSection title="Terminplanung erforderlich" tone="red" count={d.needsManual.length} to="/planung?filter=manuell">
                {d.needsManual.slice(0, 3).map((p) => (
                  <PlanLine key={p.id} p={p} note={p.scheduling_note} />
                ))}
              </AutoSection>
              <AutoSection title="Bald fällig, noch nicht eingeplant" tone="amber" count={d.notScheduled.length} to="/planung?filter=offen">
                {d.notScheduled.slice(0, 3).map((p) => (
                  <PlanLine key={p.id} p={p} note={`fällig ${formatDateDE(p.next_due_date)} · ${relative(d.today, p.next_due_date)}`} />
                ))}
              </AutoSection>
              <AutoSection title="Automatisch geplant" tone="blue" count={d.autoPlanned.length} to="/planung?filter=automatisch">
                {d.autoPlanned.slice(0, 3).map((a) => (
                  <Link key={a.id} to={`/termine/${a.id}`} className="block truncate text-sm text-gray-700 hover:text-blue-700">
                    {customerLabel(a.customers)} · {formatDateTimeDE(a.starts_at)}
                  </Link>
                ))}
              </AutoSection>
              <AutoSection title="Fehlgeschlagene Benachrichtigungen" tone="red" count={d.failedNotifications.length} to="/benachrichtigungen?status=failed">
                {d.failedNotifications.slice(0, 3).map((n) => (
                  <p key={n.id} className="truncate text-sm text-gray-700" title={n.error_message ?? ""}>
                    {CHANNELS[n.channel as keyof typeof CHANNELS]} an {n.recipient}
                  </p>
                ))}
              </AutoSection>
            </div>
          </Card>

          <Card padded={false}>
            <CardHeader title="Schnellaktionen" />
            <div className="grid grid-cols-2 gap-2 p-4">
              <QuickAction to="/kunden/neu" icon={UserPlus} label="Neuer Kunde" />
              <QuickAction to="/anlagen/neu" icon={Flame} label="Neue Anlage" />
              <QuickAction to="/termine/neu" icon={ClipboardList} label="Neue Wartung" />
              <QuickAction to="/protokolle" icon={FileText} label="Protokolle" />
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}

function relative(today: string, due: string) {
  const days = daysBetween(today, due);
  if (days < 0) return `seit ${-days} Tagen überfällig`;
  if (days === 0) return "heute";
  return `in ${days} Tagen`;
}

function AutoSection({
  title,
  count,
  tone,
  to,
  children,
}: {
  title: string;
  count: number;
  tone: "red" | "amber" | "blue";
  to: string;
  children: React.ReactNode;
}) {
  return (
    <div className="px-5 py-3.5">
      <Link to={to} className="flex items-center justify-between gap-2 text-sm font-medium text-gray-900 hover:text-blue-700">
        {title}
        <Badge tone={count ? tone : "gray"}>{count}</Badge>
      </Link>
      {count > 0 && <div className="mt-2 space-y-1">{children}</div>}
    </div>
  );
}

function PlanLine({ p, note }: { p: PlanItem; note: string | null }) {
  const c = p.customers as unknown as Parameters<typeof customerLabel>[0];
  return (
    <Link to={`/planung/plaene/${p.id}`} className="block text-sm hover:text-blue-700">
      <span className="block truncate text-gray-700">{customerLabel(c)}</span>
      {note && <span className="block truncate text-xs text-gray-500">{note}</span>}
    </Link>
  );
}

function PlanList({ plans, today, tone }: { plans: PlanItem[]; today: string; tone: "red" | "amber" }) {
  return (
    <ul className="divide-y divide-gray-100 border-t border-gray-100">
      {plans.map((p) => {
        const c = p.customers as unknown as Parameters<typeof addressLabel>[0] & Parameters<typeof customerLabel>[0];
        return (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-gray-900">{customerLabel(c)}</p>
              <p className="text-xs text-gray-500">
                {systemShort(p.heating_systems as unknown as Parameters<typeof systemShort>[0])} · fällig seit {formatDateDE(p.next_due_date)} ·{" "}
                {relative(today, p.next_due_date)} · kein Termin
              </p>
            </div>
            <ButtonLink to={`/termine/neu?plan=${p.id}`} size="sm" variant={tone === "red" ? "primary" : "secondary"}>
              Termin planen
            </ButtonLink>
          </li>
        );
      })}
    </ul>
  );
}

function QuickAction({ to, icon: Icon, label }: { to: string; icon: typeof Plus; label: string }) {
  return (
    <Link to={to} className="flex flex-col items-center gap-2 rounded-lg border border-gray-200 px-3 py-4 text-center text-sm font-medium text-gray-700 hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700">
      <Icon className="size-5 text-gray-400" />
      {label}
    </Link>
  );
}
