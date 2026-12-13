import { Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { data, Form, useFetcher, useNavigation } from "react-router";

import type { Route } from "./+types/new";
import { systemShort } from "~/components/app/appointments";
import { Button, ButtonLink } from "~/components/ui/button";
import { Alert, Card, PageHeader } from "~/components/ui/display";
import { Checkbox, FormError, FormSection, SelectField, TextAreaField, TextField } from "~/components/ui/form";
import { createAppointment } from "~/lib/appointments.server";
import { ctx } from "~/lib/auth.server";
import { redirectWithFlash } from "~/lib/flash.server";
import { INTERVAL_OPTIONS } from "~/lib/labels";
import { customerOptions, systemsByCustomer } from "~/lib/queries.server";
import { coreCtx } from "~/lib/supabase.server";
import { appointmentSchema, parseForm } from "~/lib/validation";
import { busyIntervals } from "../../../../supabase/functions/_shared/automation.ts";
import { findFreeSlot } from "../../../../supabase/functions/_shared/scheduling.ts";
import { addDays, formatDateTimeDE, todayInTz, zonedParts, zonedToUtc } from "../../../../supabase/functions/_shared/time.ts";

export const meta = () => [{ title: "Neue Wartung · Wartungsmanager" }];

export async function loader({ request, context }: Route.LoaderArgs) {
  const { supabase, user } = ctx(context);
  const url = new URL(request.url);
  const [customers, systems, employees, profile, plans] = await Promise.all([
    customerOptions(supabase),
    systemsByCustomer(supabase),
    supabase.from("employees").select("id, full_name").eq("is_active", true).order("full_name"),
    supabase.from("profiles").select("default_duration_minutes, default_interval_months").eq("id", user.id).single(),
    supabase.from("maintenance_plans").select("id, customer_id, heating_system_id, interval_months, next_due_date").eq("is_active", true),
  ]);
  const planId = url.searchParams.get("plan");
  const plan = planId ? (plans.data ?? []).find((p) => p.id === planId) : null;
  const today = todayInTz();
  const dateParam = url.searchParams.get("datum");
  const defaultDate = dateParam ?? (plan && plan.next_due_date > today ? plan.next_due_date : addDays(today, 1));

  return {
    customers,
    systems,
    plans: plans.data ?? [],
    employees: employees.data ?? [],
    defaults: {
      customer_id: plan?.customer_id ?? url.searchParams.get("kunde") ?? "",
      heating_system_id: plan?.heating_system_id ?? url.searchParams.get("anlage") ?? "",
      date: defaultDate,
      start_time: url.searchParams.get("zeit") ?? "08:00",
      duration_minutes: String(profile.data?.default_duration_minutes ?? 90),
      interval_months: String(plan?.interval_months ?? profile.data?.default_interval_months ?? 12),
      title: "Heizungswartung",
    },
    idempotencyKey: crypto.randomUUID(),
    today,
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { supabase, user } = ctx(context);
  const fd = await request.formData();

  if (fd.get("intent") === "suggest") {
    const from = String(fd.get("date") || todayInTz());
    const duration = Math.max(15, Number(fd.get("duration_minutes")) || 90);
    const [{ data: hours }, start] = [await supabase.from("working_hours").select("weekday, start_time, end_time, is_available, employee_id"), zonedToUtc(from, "00:00")];
    const { busy, googleError } = await busyIntervals(coreCtx(), user.id, start, zonedToUtc(addDays(from, 43), "00:00"));
    const slot = findFreeSlot({
      fromDate: from < todayInTz() ? todayInTz() : from,
      toDate: addDays(from, 42),
      durationMinutes: duration,
      workingHours: hours ?? [],
      busy,
      notBefore: Date.now() + 60 * 60_000,
    });
    if (!slot) return { suggestion: null, message: "Kein freier Termin in den nächsten 6 Wochen gefunden." };
    const p = zonedParts(slot.start);
    return {
      suggestion: { date: p.date, time: p.time },
      message: `Nächster freier Termin: ${formatDateTimeDE(slot.start)}${googleError ? " (Google Kalender nicht geprüft)" : ""}`,
    };
  }

  const parsed = parseForm(appointmentSchema, fd);
  if (!parsed.ok) return data({ errors: parsed.errors, values: parsed.values, conflict: false }, { status: 400 });
  const result = await createAppointment(supabase, user, parsed.data);
  if (!result.ok) {
    return data(
      {
        errors: { [result.field ?? "_form"]: result.error, _form: result.error } as Record<string, string>,
        values: parsed.values,
        conflict: !!result.conflicts,
      },
      { status: 400 },
    );
  }
  const notices: string[] = [result.duplicate ? "Termin war bereits gespeichert." : "Wartungstermin angelegt."];
  const integ = result.integration as { calendar?: string; customer?: { status: string } };
  if (integ.calendar === "failed") notices.push("Google-Synchronisierung fehlgeschlagen.");
  if (integ.customer?.status === "manual") notices.push("Kunde muss manuell informiert werden (kein Kanal mit Einwilligung).");
  if (integ.customer?.status === "failed") notices.push("Benachrichtigung an Kunden fehlgeschlagen.");
  return redirectWithFlash(request, `/termine/${result.id}`, {
    type: notices.length > 1 ? "info" : "success",
    message: notices.join(" "),
  });
}

export default function NewAppointment({ loaderData: d, actionData }: Route.ComponentProps) {
  const ad = actionData as { errors?: Record<string, string>; values?: Record<string, string>; conflict?: boolean } | undefined;
  const v: Record<string, string | undefined> = { ...d.defaults, ...(ad?.values ?? {}) };
  const e = ad?.errors ?? {};
  const busy = useNavigation().state === "submitting";
  const [customerId, setCustomerId] = useState(v.customer_id ?? "");
  const systems = useMemo(() => d.systems.filter((s) => s.customer_id === customerId), [d.systems, customerId]);
  const [systemId, setSystemId] = useState(v.heating_system_id ?? "");
  const suggest = useFetcher<{ suggestion: { date: string; time: string } | null; message: string }>();
  const dateRef = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLInputElement>(null);
  const durationRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!systems.some((s) => s.id === systemId)) setSystemId(systems.length === 1 ? systems[0].id : "");
  }, [systems, systemId]);
  useEffect(() => {
    const s = suggest.data?.suggestion;
    if (s && dateRef.current && timeRef.current) {
      dateRef.current.value = s.date;
      timeRef.current.value = s.time;
    }
  }, [suggest.data]);

  const plan = d.plans.find((p) => p.heating_system_id === systemId);

  return (
    <>
      <PageHeader title="Neue Wartung planen" back={{ to: "/planung", label: "Wartungsplanung" }} />
      <Form method="post" noValidate>
        <input type="hidden" name="idempotency_key" value={v.idempotency_key ?? d.idempotencyKey} />
        <Card>
          <FormError errors={e} />
          {ad?.conflict && (
            <div className="mt-3">
              <Checkbox name="allow_conflict" label="Trotzdem speichern" description="Der Termin wird trotz Überschneidung angelegt." />
            </div>
          )}
          <div className="mt-2">
            <FormSection title="Kunde & Anlage">
              <SelectField
                label="Kunde"
                name="customer_id"
                required
                placeholder="Kunde auswählen …"
                options={d.customers}
                value={customerId}
                onChange={(ev) => setCustomerId(ev.target.value)}
                error={e.customer_id}
              />
              <SelectField
                label="Heizungsanlage"
                name="heating_system_id"
                required
                placeholder={customerId ? (systems.length ? "Anlage auswählen …" : "Kunde hat keine Anlage") : "Zuerst Kunde wählen"}
                options={systems.map((s) => ({ value: s.id, label: systemShort(s) }))}
                value={systemId}
                onChange={(ev) => setSystemId(ev.target.value)}
                error={e.heating_system_id}
                hint={
                  customerId && !systems.length ? (
                    <a href={`/anlagen/neu?kunde=${customerId}`} className="text-blue-600 hover:underline">
                      Anlage anlegen
                    </a>
                  ) : undefined
                }
              />
            </FormSection>
            <FormSection title="Termin" description="Zeitzone: Europe/Berlin. Überschneidungen mit Terminen, Sperrzeiten und Google Kalender werden geprüft.">
              <TextField ref={dateRef} label="Wartungsdatum" name="date" type="date" required defaultValue={v.date} error={e.date} min={d.today} />
              <TextField ref={timeRef} label="Startzeit" name="start_time" type="time" step={900} required defaultValue={v.start_time} error={e.start_time} />
              <TextField ref={durationRef} label="Dauer (Minuten)" name="duration_minutes" type="number" min={15} max={720} step={15} required defaultValue={v.duration_minutes} error={e.duration_minutes} />
              <div className="flex items-end">
                <Button
                  variant="secondary"
                  icon={<Sparkles className="size-4" />}
                  loading={suggest.state !== "idle"}
                  onClick={() =>
                    suggest.submit(
                      { intent: "suggest", date: dateRef.current?.value ?? "", duration_minutes: durationRef.current?.value ?? "90" },
                      { method: "post" },
                    )
                  }
                >
                  Freien Termin vorschlagen
                </Button>
              </div>
              {suggest.data && (
                <Alert type={suggest.data.suggestion ? "success" : "warning"} className="sm:col-span-2">
                  {suggest.data.message}
                </Alert>
              )}
              {d.employees.length > 0 && (
                <SelectField
                  label="Zuständiger Mitarbeiter"
                  name="assigned_employee_id"
                  placeholder="Nicht zugewiesen"
                  options={d.employees.map((m) => ({ value: m.id, label: m.full_name }))}
                  defaultValue={v.assigned_employee_id}
                />
              )}
            </FormSection>
            <FormSection title="Details">
              <TextField label="Titel" name="title" required defaultValue={v.title} error={e.title} className="sm:col-span-2" />
              <TextAreaField label="Beschreibung" name="description" defaultValue={v.description} hint="Erscheint im Kalender." className="sm:col-span-2" />
              <TextAreaField label="Interne Notizen" name="internal_notes" defaultValue={v.internal_notes} hint="Nur für Sie sichtbar." className="sm:col-span-2" />
            </FormSection>
            <FormSection title="Wartungsintervall & Benachrichtigung">
              <SelectField
                label="Wartungsintervall"
                name="interval_months"
                defaultValue={plan ? String(plan.interval_months) : v.interval_months}
                key={plan?.id ?? "none"}
                options={[
                  ...INTERVAL_OPTIONS.map((o) => ({ value: String(o.value), label: o.label })),
                  { value: "18", label: "Alle 18 Monate" },
                  { value: "36", label: "Alle 3 Jahre" },
                  { value: "0", label: "Keine regelmäßige Wartung" },
                ]}
                hint={plan ? "Bestehender Wartungsplan wird verwendet." : "Legt einen Wartungsplan für Folgewartungen an."}
              />
              <div className="space-y-3 sm:col-span-2">
                <Checkbox name="notify_customer" label="Kunden benachrichtigen" description="Über den bevorzugten Kanal mit Einwilligung." defaultChecked={v.notify_customer !== undefined ? v.notify_customer === "on" : true} />
                <Checkbox name="notify_technician" label="Mich über den neuen Termin informieren" defaultChecked={v.notify_technician !== undefined ? v.notify_technician === "on" : true} />
              </div>
            </FormSection>
          </div>
        </Card>
        <div className="mt-4 flex justify-end gap-2">
          <ButtonLink to="/planung" variant="ghost">
            Abbrechen
          </ButtonLink>
          <Button type="submit" loading={busy}>
            Termin speichern
          </Button>
        </div>
      </Form>
    </>
  );
}
