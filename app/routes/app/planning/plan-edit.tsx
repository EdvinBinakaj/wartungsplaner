import { CalendarPlus, Trash2 } from "lucide-react";
import { data, Form, useNavigation } from "react-router";

import type { Route } from "./+types/plan-edit";
import { customerLabel, systemShort } from "~/components/app/appointments";
import { Button, ButtonLink } from "~/components/ui/button";
import { Alert, Card, PageHeader } from "~/components/ui/display";
import { Checkbox, FormError, FormSection, SelectField, TextAreaField, TextField } from "~/components/ui/form";
import { ConfirmAction } from "~/components/ui/interactive";
import { audit } from "~/lib/appointments.server";
import { ctx } from "~/lib/auth.server";
import { redirectWithFlash } from "~/lib/flash.server";
import { INTERVAL_OPTIONS } from "~/lib/labels";
import { parseForm, planSchema } from "~/lib/validation";
import { formatDateTimeDE } from "../../../../supabase/functions/_shared/time.ts";

export const meta = () => [{ title: "Wartungsplan · Wartungsmanager" }];

export async function loader({ params, context }: Route.LoaderArgs) {
  const { supabase } = ctx(context);
  const { data: plan } = await supabase
    .from("maintenance_plans")
    .select("*, customers(id, first_name, last_name, company_name), heating_systems(id, system_name, heating_type, manufacturer, model)")
    .eq("id", params.id)
    .maybeSingle();
  if (!plan) throw data("Wartungsplan nicht gefunden.", { status: 404 });
  return { plan };
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const { supabase, user } = ctx(context);
  const fd = await request.formData();
  if (fd.get("intent") === "delete") {
    const { error } = await supabase.from("maintenance_plans").delete().eq("id", params.id);
    if (error) return data({ errors: { _form: error.message }, values: {} }, { status: 400 });
    await audit(supabase, user, "delete", "maintenance_plan", params.id);
    return redirectWithFlash(request, "/planung", { type: "success", message: "Wartungsplan gelöscht. Bestehende Termine bleiben erhalten." });
  }
  const parsed = parseForm(planSchema, fd);
  if (!parsed.ok) return data({ errors: parsed.errors, values: parsed.values }, { status: 400 });
  const { error } = await supabase
    .from("maintenance_plans")
    .update({ ...parsed.data, scheduling_status: "ok", scheduling_note: null })
    .eq("id", params.id);
  if (error) return data({ errors: { _form: error.message }, values: parsed.values }, { status: 400 });
  await audit(supabase, user, "update", "maintenance_plan", params.id, null, parsed.data);
  return redirectWithFlash(request, "/planung", { type: "success", message: "Wartungsplan gespeichert." });
}

export default function PlanEdit({ loaderData, actionData }: Route.ComponentProps) {
  const p = loaderData.plan;
  const v = (actionData?.values ?? {}) as Record<string, string>;
  const e = (actionData?.errors ?? {}) as Record<string, string>;
  const busy = useNavigation().state === "submitting";
  const val = (k: keyof typeof p) => v[k as string] ?? (p[k] == null ? undefined : String(p[k]));
  const intervalOptions = [...INTERVAL_OPTIONS, { value: 18, label: "Alle 18 Monate" }, { value: 36, label: "Alle 3 Jahre" }];
  if (!intervalOptions.some((o) => o.value === p.interval_months)) intervalOptions.push({ value: p.interval_months, label: `Alle ${p.interval_months} Monate` });

  return (
    <>
      <PageHeader
        back={{ to: "/planung", label: "Wartungsplanung" }}
        title={p.plan_name}
        description={`${customerLabel(p.customers)} · ${systemShort(p.heating_systems)}`}
        actions={
          <>
            <ButtonLink to={`/termine/neu?plan=${p.id}`} variant="primary" icon={<CalendarPlus className="size-4" />}>
              Termin planen
            </ButtonLink>
            <ConfirmAction intent="delete" label="Löschen" icon={<Trash2 className="size-4" />} title="Wartungsplan löschen?" description="Bestehende Termine und Protokolle bleiben erhalten. Es werden keine weiteren Wartungen automatisch geplant." />
          </>
        }
      />
      {p.scheduling_status === "needs_manual" && (
        <Alert type="error" className="mb-4" title="Terminplanung erforderlich">
          {p.scheduling_note} {p.last_scheduling_attempt_at && `(letzter Versuch ${formatDateTimeDE(p.last_scheduling_attempt_at)})`}
        </Alert>
      )}
      <Form method="post" noValidate>
        <Card>
          <FormError errors={e} />
          <div className="mt-2">
            <FormSection title="Intervall & Fälligkeit">
              <TextField label="Bezeichnung" name="plan_name" required defaultValue={val("plan_name")} error={e.plan_name} className="sm:col-span-2" />
              <SelectField label="Wartungsintervall" name="interval_months" defaultValue={val("interval_months")} options={intervalOptions.map((o) => ({ value: String(o.value), label: o.label }))} error={e.interval_months} />
              <TextField label="Letzte Wartung" name="last_maintenance_date" type="date" defaultValue={val("last_maintenance_date")} error={e.last_maintenance_date} />
              <TextField label="Nächste Fälligkeit" name="next_due_date" type="date" required defaultValue={val("next_due_date")} error={e.next_due_date} />
            </FormSection>
            <FormSection title="Automatik" description="Wann und wie der Termin eingeplant und angekündigt wird.">
              <Checkbox name="auto_schedule" label="Automatisch einplanen" description="Das System sucht einen freien Termin innerhalb der Vorlaufzeit." defaultChecked={v.auto_schedule !== undefined ? v.auto_schedule === "on" : p.auto_schedule} className="sm:col-span-2" />
              <TextField label="Vorlaufzeit (Tage)" name="scheduling_lead_days" type="number" min={1} max={365} defaultValue={val("scheduling_lead_days")} error={e.scheduling_lead_days} hint="So viele Tage vor Fälligkeit wird geplant." />
              <TextField label="Kunden-Erinnerung (Tage vorher)" name="customer_reminder_days" type="number" min={0} max={60} defaultValue={val("customer_reminder_days")} error={e.customer_reminder_days} />
              <TextField label="Handwerker-Erinnerung (Tage vorher)" name="handwerker_reminder_days" type="number" min={0} max={60} defaultValue={val("handwerker_reminder_days")} error={e.handwerker_reminder_days} />
              <Checkbox name="is_active" label="Plan aktiv" defaultChecked={v.is_active !== undefined ? v.is_active === "on" : p.is_active} className="sm:col-span-2" />
              <TextAreaField label="Notizen" name="notes" defaultValue={val("notes")} className="sm:col-span-2" />
            </FormSection>
          </div>
        </Card>
        <div className="mt-4 flex justify-end gap-2">
          <ButtonLink to="/planung" variant="ghost">
            Abbrechen
          </ButtonLink>
          <Button type="submit" loading={busy}>
            Speichern
          </Button>
        </div>
      </Form>
    </>
  );
}
