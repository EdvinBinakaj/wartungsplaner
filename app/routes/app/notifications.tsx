import { AlertTriangle, Bell, CheckCircle2, ListTodo, RotateCw, X } from "lucide-react";
import { data, Link, useFetcher } from "react-router";

import type { Route } from "./+types/notifications";
import { ActionButton, FilterPills } from "~/components/ui/interactive";
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader } from "~/components/ui/display";
import { Pagination, TBody, Td, THead, Table, Th } from "~/components/ui/table";
import { ctx } from "~/lib/auth.server";
import { integrationStatus } from "~/lib/env.server";
import { CHANNELS, EVENT_KINDS, INTEGRATION_LABELS, NOTIFICATION_STATUS } from "~/lib/labels";
import { pageParams } from "~/lib/queries.server";
import { coreCtx } from "~/lib/supabase.server";
import { afterAppointmentSaved } from "../../../supabase/functions/_shared/automation.ts";
import { retryNotification } from "../../../supabase/functions/_shared/notifications.ts";
import { formatDateTimeDE } from "../../../supabase/functions/_shared/time.ts";

export const meta = () => [{ title: "Benachrichtigungen · Wartungsmanager" }];

export async function loader({ request, context }: Route.LoaderArgs) {
  const { supabase } = ctx(context);
  const url = new URL(request.url);
  const status = url.searchParams.get("status") ?? "";
  const channel = url.searchParams.get("kanal") ?? "";
  const { page, pageSize, from, to } = pageParams(url, 30);
  let logs = supabase
    .from("notification_logs")
    .select("id, channel, recipient_type, recipient, subject, status, error_message, retry_count, next_retry_at, created_at, sent_at, customer_id, appointment_id, customers(first_name, last_name)", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(from, to);
  if (status) logs = logs.eq("status", status);
  if (channel) logs = logs.eq("channel", channel);
  const [l, events, tasks] = await Promise.all([
    logs,
    supabase.from("system_events").select("*").is("resolved_at", null).order("created_at", { ascending: false }).limit(50),
    supabase.from("manual_tasks").select("*, customers(first_name, last_name)").eq("status", "open").order("created_at", { ascending: false }).limit(50),
  ]);
  return {
    logs: l.data ?? [],
    total: l.count ?? 0,
    page,
    pageSize,
    events: events.data ?? [],
    tasks: tasks.data ?? [],
    integrations: integrationStatus(),
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { supabase, user } = ctx(context);
  const fd = await request.formData();
  const intent = fd.get("intent");
  const id = String(fd.get("id") ?? "");

  if (intent === "retry-log") {
    // Besitz über RLS prüfen, Versand über privilegierten Kern
    const { data: log } = await supabase.from("notification_logs").select("id").eq("id", id).maybeSingle();
    if (!log) throw data("Nicht gefunden", { status: 404 });
    const r = await retryNotification(coreCtx(), id, true);
    return r.status === "sent" ? { ok: true, message: "Nachricht erfolgreich gesendet." } : { ok: false, message: `Erneut fehlgeschlagen: ${r.error ?? r.status}` };
  }
  if (intent === "retry-event") {
    const { data: ev } = await supabase.from("system_events").select("*").eq("id", id).maybeSingle();
    if (!ev) throw data("Nicht gefunden", { status: 404 });
    if (ev.notification_log_id) {
      const r = await retryNotification(coreCtx(), ev.notification_log_id, true);
      return r.status === "sent" ? { ok: true, message: "Erfolgreich gesendet." } : { ok: false, message: `Erneut fehlgeschlagen: ${r.error ?? r.status}` };
    }
    if (ev.kind === "calendar_sync" && ev.appointment_id) {
      const r = await afterAppointmentSaved(coreCtx(), ev.appointment_id, "changed", { notifyCustomer: false, notifyTechnician: false });
      return r.calendar === "failed" ? { ok: false, message: "Synchronisierung erneut fehlgeschlagen." } : { ok: true, message: "Synchronisiert." };
    }
    if (ev.kind === "scheduling" && ev.maintenance_plan_id) {
      await supabase.from("maintenance_plans").update({ scheduling_status: "ok", scheduling_note: null }).eq("id", ev.maintenance_plan_id);
      await supabase.from("system_events").update({ resolved_at: new Date().toISOString() }).eq("id", id);
      const { runAutomationForUser } = await import("../../../supabase/functions/_shared/automation.ts");
      const s = await runAutomationForUser(coreCtx(), user.id, "manual");
      return { ok: s.errors.length === 0, message: `${s.appointments_created} Termin(e) geplant, ${s.needs_manual} benötigen manuelle Planung.` };
    }
    return { ok: false, message: "Für dieses Ereignis gibt es keinen automatischen Wiederholungsversuch." };
  }
  if (intent === "resolve-event") {
    await supabase.from("system_events").update({ resolved_at: new Date().toISOString() }).eq("id", id);
    return { ok: true, message: "Als erledigt markiert." };
  }
  if (intent === "task-done" || intent === "task-dismiss") {
    await supabase
      .from("manual_tasks")
      .update({ status: intent === "task-done" ? "done" : "dismissed", completed_at: new Date().toISOString() })
      .eq("id", id);
    return { ok: true, message: "Aufgabe aktualisiert." };
  }
  throw data("Unbekannte Aktion", { status: 400 });
}

export default function Notifications({ loaderData: d }: Route.ComponentProps) {
  const result = useFetcher<{ ok: boolean; message: string }>();
  const missing = Object.entries(d.integrations).filter(([, v]) => !v.configured);
  return (
    <>
      <PageHeader title="Benachrichtigungen" description="Versandverlauf, Fehler und manuelle Aufgaben" />
      {missing.length > 0 && (
        <Alert type="info" className="mb-6" title="Nicht alle Kanäle sind eingerichtet" action={<Link to="/einstellungen/integrationen" className="text-sm font-medium text-blue-700 hover:underline">Integrationen</Link>}>
          {missing.map(([k, v]) => `${INTEGRATION_LABELS[k as keyof typeof INTEGRATION_LABELS]} (fehlt: ${v.missing.join(", ")})`).join(" · ")}. Über diese Kanäle wird nichts versendet.
        </Alert>
      )}
      {result.data && (
        <Alert type={result.data.ok ? "success" : "error"} className="mb-4">
          {result.data.message}
        </Alert>
      )}

      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <Card padded={false}>
          <CardHeader icon={AlertTriangle} title="Fehlerübersicht" description="Fehlgeschlagene Synchronisierungen, Versand und Planung" />
          {d.events.length === 0 ? (
            <EmptyState compact icon={CheckCircle2} title="Keine offenen Fehler" />
          ) : (
            <ul className="divide-y divide-gray-100">
              {d.events.map((ev) => (
                <li key={ev.id} className="px-5 py-3 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Badge tone={ev.severity === "error" ? "red" : "amber"}>{EVENT_KINDS[ev.kind] ?? ev.kind}</Badge>
                      <p className="mt-1 text-gray-800">{ev.message}</p>
                      <p className="text-xs text-gray-500">
                        {formatDateTimeDE(ev.created_at)}
                        {ev.retry_count > 0 && ` · ${ev.retry_count + 1}× aufgetreten`}
                        {ev.appointment_id && (
                          <>
                            {" · "}
                            <Link to={`/termine/${ev.appointment_id}`} className="text-blue-600 hover:underline">Termin</Link>
                          </>
                        )}
                        {ev.maintenance_plan_id && (
                          <>
                            {" · "}
                            <Link to={`/planung/plaene/${ev.maintenance_plan_id}`} className="text-blue-600 hover:underline">Wartungsplan</Link>
                          </>
                        )}
                      </p>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <result.Form method="post">
                        <input type="hidden" name="id" value={ev.id} />
                        <button type="submit" name="intent" value="retry-event" className="rounded p-1.5 text-gray-500 hover:bg-gray-100 hover:text-blue-700" title="Erneut versuchen">
                          <RotateCw className="size-4" />
                        </button>
                      </result.Form>
                      <ActionButton intent="resolve-event" fields={{ id: ev.id }} variant="ghost" icon={<X className="size-4" />}>
                        <span className="sr-only">Erledigt</span>
                      </ActionButton>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card padded={false}>
          <CardHeader icon={ListTodo} title="Manuelle Aufgaben" description="Z. B. Kunden ohne Kanal mit Einwilligung" />
          {d.tasks.length === 0 ? (
            <EmptyState compact icon={CheckCircle2} title="Keine offenen Aufgaben" />
          ) : (
            <ul className="divide-y divide-gray-100">
              {d.tasks.map((t) => (
                <li key={t.id} className="px-5 py-3 text-sm">
                  <p className="font-medium text-gray-900">{t.title}</p>
                  {t.details && (
                    <details className="mt-1 text-xs text-gray-600">
                      <summary className="cursor-pointer text-gray-500">Details & Nachrichtentext</summary>
                      <p className="mt-1 whitespace-pre-wrap">{t.details}</p>
                    </details>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="text-xs text-gray-500">{formatDateTimeDE(t.created_at)}</span>
                    {t.customer_id && <Link to={`/kunden/${t.customer_id}`} className="text-xs text-blue-600 hover:underline">Kunde</Link>}
                    {t.appointment_id && <Link to={`/termine/${t.appointment_id}`} className="text-xs text-blue-600 hover:underline">Termin</Link>}
                    <span className="flex-1" />
                    <ActionButton intent="task-done" fields={{ id: t.id }} variant="success">
                      Erledigt
                    </ActionButton>
                    <ActionButton intent="task-dismiss" fields={{ id: t.id }} variant="ghost">
                      Verwerfen
                    </ActionButton>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card padded={false}>
        <div className="flex flex-col gap-3 border-b border-gray-100 p-4 lg:flex-row lg:items-center lg:justify-between">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Bell className="size-5 text-gray-400" /> Versandverlauf
          </h2>
          <div className="flex flex-wrap gap-2">
            <FilterPills param="status" options={[{ value: "", label: "Alle" }, { value: "sent", label: "Gesendet" }, { value: "failed", label: "Fehlgeschlagen" }, { value: "pending", label: "Ausstehend" }]} />
            <FilterPills param="kanal" options={[{ value: "", label: "Alle Kanäle" }, ...Object.entries(CHANNELS).map(([value, label]) => ({ value, label }))]} />
          </div>
        </div>
        {d.logs.length === 0 ? (
          <EmptyState icon={Bell} title="Keine Nachrichten" description="Hier erscheint jede versendete oder fehlgeschlagene Nachricht." />
        ) : (
          <>
            <Table>
              <THead>
                <Th>Zeitpunkt</Th>
                <Th>Nachricht</Th>
                <Th className="hidden md:table-cell">Empfänger</Th>
                <Th>Status</Th>
                <Th />
              </THead>
              <TBody>
                {d.logs.map((l) => {
                  const c = l.customers as unknown as { first_name: string; last_name: string } | null;
                  return (
                    <tr key={l.id}>
                      <Td className="text-xs whitespace-nowrap text-gray-500 tabular-nums">{formatDateTimeDE(l.sent_at ?? l.created_at)}</Td>
                      <Td>
                        <p className="max-w-xs truncate text-gray-900">{l.subject}</p>
                        <p className="text-xs text-gray-500">
                          {CHANNELS[l.channel as keyof typeof CHANNELS]} · {l.recipient_type === "customer" ? (c ? `${c.first_name} ${c.last_name}` : "Kunde") : "Handwerker"}
                        </p>
                        {l.error_message && <p className="max-w-md text-xs text-red-600">{l.error_message}</p>}
                      </Td>
                      <Td className="hidden text-xs text-gray-600 md:table-cell">{l.recipient}</Td>
                      <Td>
                        <Badge tone={NOTIFICATION_STATUS[l.status]?.tone ?? "gray"}>{NOTIFICATION_STATUS[l.status]?.label ?? l.status}</Badge>
                        {l.status === "failed" && l.next_retry_at && <p className="mt-1 text-[11px] text-gray-500">Nächster Versuch {formatDateTimeDE(l.next_retry_at)}</p>}
                        {l.retry_count > 0 && <p className="text-[11px] text-gray-500">{l.retry_count} Wiederholung(en)</p>}
                      </Td>
                      <Td className="text-right">
                        {l.status === "failed" && (
                          <result.Form method="post">
                            <input type="hidden" name="id" value={l.id} />
                            <button type="submit" name="intent" value="retry-log" className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-blue-600 hover:bg-blue-50">
                              <RotateCw className="size-3.5" /> Erneut senden
                            </button>
                          </result.Form>
                        )}
                      </Td>
                    </tr>
                  );
                })}
              </TBody>
            </Table>
            <Pagination page={d.page} pageSize={d.pageSize} total={d.total} />
          </>
        )}
      </Card>
    </>
  );
}
