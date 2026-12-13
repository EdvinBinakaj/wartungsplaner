import { data } from "react-router";

import type { Route } from "./+types/new";
import { SystemForm } from "~/components/app/system-form";
import { PageHeader } from "~/components/ui/display";
import { audit } from "~/lib/appointments.server";
import { ctx } from "~/lib/auth.server";
import { redirectWithFlash } from "~/lib/flash.server";
import { customerOptions } from "~/lib/queries.server";
import { heatingSystemSchema, parseForm } from "~/lib/validation";
import { addMonths, todayInTz } from "../../../../supabase/functions/_shared/time.ts";

export const meta = () => [{ title: "Neue Heizungsanlage · Wartungsmanager" }];

export async function loader({ request, context }: Route.LoaderArgs) {
  const { supabase, user } = ctx(context);
  const [customers, profile] = await Promise.all([
    customerOptions(supabase),
    supabase.from("profiles").select("default_interval_months").eq("id", user.id).single(),
  ]);
  return {
    customers,
    preselect: new URL(request.url).searchParams.get("kunde"),
    defaultInterval: profile.data?.default_interval_months ?? 12,
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { supabase, user } = ctx(context);
  const parsed = parseForm(heatingSystemSchema, await request.formData());
  if (!parsed.ok) return data({ errors: parsed.errors, values: parsed.values }, { status: 400 });
  const { create_plan, plan_interval_months, plan_last_date, ...system } = parsed.data;
  if (plan_last_date && plan_last_date > todayInTz()) {
    return data({ errors: { plan_last_date: "Datum liegt in der Zukunft." }, values: parsed.values }, { status: 400 });
  }

  const { data: created, error } = await supabase
    .from("heating_systems")
    .insert({ ...system, user_id: user.id })
    .select("id")
    .single();
  if (error || !created) {
    return data({ errors: { _form: `Speichern fehlgeschlagen: ${error?.message}` }, values: parsed.values }, { status: 400 });
  }

  if (create_plan) {
    const interval = plan_interval_months ?? 12;
    const { data: profile } = await supabase.from("profiles").select("default_lead_days").eq("id", user.id).single();
    await supabase.from("maintenance_plans").insert({
      user_id: user.id,
      customer_id: system.customer_id,
      heating_system_id: created.id,
      plan_name: interval === 12 ? "Jährliche Wartung" : `Wartung alle ${interval} Monate`,
      interval_months: interval,
      last_maintenance_date: plan_last_date,
      next_due_date: plan_last_date ? addMonths(plan_last_date, interval) : todayInTz(),
      scheduling_lead_days: profile?.default_lead_days ?? 30,
    });
  }
  await audit(supabase, user, "create", "heating_system", created.id);
  return redirectWithFlash(request, `/anlagen/${created.id}`, { type: "success", message: "Heizungsanlage angelegt." });
}

export default function NewSystem({ loaderData, actionData }: Route.ComponentProps) {
  return (
    <>
      <PageHeader title="Neue Heizungsanlage" back={{ to: "/anlagen", label: "Heizungsanlagen" }} />
      <SystemForm
        isNew
        customers={loaderData.customers}
        defaultInterval={loaderData.defaultInterval}
        defaults={actionData?.values ?? { customer_id: loaderData.preselect, is_active: true, create_plan: true }}
        errors={actionData?.errors}
        submitLabel="Anlage anlegen"
        cancelTo={loaderData.preselect ? `/kunden/${loaderData.preselect}` : "/anlagen"}
      />
    </>
  );
}
