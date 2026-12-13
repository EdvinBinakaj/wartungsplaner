import { data, Form, useNavigation } from "react-router";

import type { Route } from "./+types/maintenance";
import { Button } from "~/components/ui/button";
import { Card } from "~/components/ui/display";
import { Checkbox, FormError, FormSection, SelectField, TextField } from "~/components/ui/form";
import { audit } from "~/lib/appointments.server";
import { ctx } from "~/lib/auth.server";
import { dataWithFlash } from "~/lib/flash.server";
import { INTERVAL_OPTIONS } from "~/lib/labels";
import { maintenanceSettingsSchema, parseForm } from "~/lib/validation";

export const meta = () => [{ title: "Wartung & Automatik · Einstellungen" }];

export async function loader({ context }: Route.LoaderArgs) {
  const { supabase, user } = ctx(context);
  const [{ data: profile }, { data: prefs }] = await Promise.all([
    supabase.from("profiles").select("default_duration_minutes, default_interval_months, default_lead_days, auto_schedule_enabled").eq("id", user.id).single(),
    supabase.from("notification_preferences").select("technician_reminder_days, customer_reminder_days").eq("user_id", user.id).maybeSingle(),
  ]);
  return { s: { ...profile, ...prefs } as Record<string, unknown> };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { supabase, user } = ctx(context);
  const fd = await request.formData();
  const parsed = parseForm(maintenanceSettingsSchema, fd);
  if (!parsed.ok) return data({ errors: parsed.errors, values: parsed.values }, { status: 400 });
  const { technician_reminder_days, customer_reminder_days, ...profile } = parsed.data;
  const [p, n] = await Promise.all([
    supabase.from("profiles").update(profile).eq("id", user.id),
    supabase.from("notification_preferences").upsert({ user_id: user.id, technician_reminder_days, customer_reminder_days }, { onConflict: "user_id" }),
  ]);
  const err = p.error ?? n.error;
  if (err) return data({ errors: { _form: err.message }, values: parsed.values }, { status: 400 });
  if (fd.get("apply_lead_days") === "on") {
    await supabase.from("maintenance_plans").update({ scheduling_lead_days: profile.default_lead_days }).eq("is_active", true);
  }
  if (fd.get("apply_reminders") === "on") {
    await supabase
      .from("maintenance_plans")
      .update({ customer_reminder_days, handwerker_reminder_days: technician_reminder_days })
      .eq("is_active", true);
  }
  await audit(supabase, user, "update", "settings", user.id, null, parsed.data);
  return dataWithFlash(request, { saved: true }, { type: "success", message: "Einstellungen gespeichert." });
}

export default function MaintenanceSettings({ loaderData, actionData }: Route.ComponentProps) {
  const a = (actionData ?? {}) as { errors?: Record<string, string>; values?: Record<string, string> };
  const v = (k: string) => a.values?.[k] ?? (loaderData.s[k] == null ? undefined : String(loaderData.s[k]));
  const busy = useNavigation().state === "submitting";
  return (
    <Form method="post" noValidate>
      <Card>
        <FormError errors={a.errors} />
        <FormSection title="Standardwerte" description="Gelten für neue Anlagen und Termine.">
          <TextField label="Wartungsdauer (Minuten)" name="default_duration_minutes" type="number" min={15} max={720} step={15} defaultValue={v("default_duration_minutes")} error={a.errors?.default_duration_minutes} />
          <SelectField
            label="Wartungsintervall"
            name="default_interval_months"
            defaultValue={v("default_interval_months")}
            options={[...INTERVAL_OPTIONS, { value: 18, label: "Alle 18 Monate" }, { value: 36, label: "Alle 3 Jahre" }].map((o) => ({ value: String(o.value), label: o.label }))}
          />
        </FormSection>
        <FormSection title="Automatische Terminplanung" description="Das System prüft regelmäßig fällige Wartungen und plant freie Termine unter Berücksichtigung von Arbeitszeiten, Sperrzeiten, Feiertagen und Google Kalender.">
          <Checkbox name="auto_schedule_enabled" label="Automatische Terminplanung aktiv" defaultChecked={a.values ? a.values.auto_schedule_enabled === "on" : loaderData.s.auto_schedule_enabled !== false} className="sm:col-span-2" />
          <TextField label="Vorlaufzeit (Tage vor Fälligkeit)" name="default_lead_days" type="number" min={1} max={365} defaultValue={v("default_lead_days")} error={a.errors?.default_lead_days} hint="Standard: 30 Tage" />
          <div className="flex items-end">
            <Checkbox name="apply_lead_days" label="Auf alle aktiven Wartungspläne anwenden" />
          </div>
        </FormSection>
        <FormSection title="Erinnerungen" description="Wie viele Tage vor dem Termin erinnert wird.">
          <TextField label="Kunde (Tage vorher)" name="customer_reminder_days" type="number" min={0} max={60} defaultValue={v("customer_reminder_days")} error={a.errors?.customer_reminder_days} />
          <TextField label="Handwerker (Tage vorher)" name="technician_reminder_days" type="number" min={0} max={60} defaultValue={v("technician_reminder_days")} error={a.errors?.technician_reminder_days} />
          <Checkbox name="apply_reminders" label="Auf alle aktiven Wartungspläne anwenden" className="sm:col-span-2" />
        </FormSection>
        <div className="mt-4 flex justify-end">
          <Button type="submit" loading={busy}>
            Speichern
          </Button>
        </div>
      </Card>
    </Form>
  );
}
