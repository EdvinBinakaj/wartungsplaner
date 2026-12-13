import { data } from "react-router";

import type { Route } from "./+types/edit";
import { SystemForm } from "~/components/app/system-form";
import { PageHeader } from "~/components/ui/display";
import { audit } from "~/lib/appointments.server";
import { ctx } from "~/lib/auth.server";
import { redirectWithFlash } from "~/lib/flash.server";
import { customerOptions } from "~/lib/queries.server";
import { heatingSystemSchema, parseForm } from "~/lib/validation";

export const meta = () => [{ title: "Anlage bearbeiten · Wartungsmanager" }];

export async function loader({ params, context }: Route.LoaderArgs) {
  const { supabase } = ctx(context);
  const { data: system } = await supabase.from("heating_systems").select("*").eq("id", params.id).maybeSingle();
  if (!system) throw data("Anlage nicht gefunden.", { status: 404 });
  return { system, customers: await customerOptions(supabase) };
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const { supabase, user } = ctx(context);
  const parsed = parseForm(heatingSystemSchema, await request.formData());
  if (!parsed.ok) return data({ errors: parsed.errors, values: parsed.values }, { status: 400 });
  const { create_plan: _a, plan_interval_months: _b, plan_last_date: _c, ...system } = parsed.data;
  const { data: before } = await supabase.from("heating_systems").select("customer_id").eq("id", params.id).single();
  const { error } = await supabase.from("heating_systems").update(system).eq("id", params.id);
  if (error) return data({ errors: { _form: error.message }, values: parsed.values }, { status: 400 });
  if (before && before.customer_id !== system.customer_id) {
    // Wartungspläne wandern mit der Anlage
    await supabase.from("maintenance_plans").update({ customer_id: system.customer_id }).eq("heating_system_id", params.id);
  }
  await audit(supabase, user, "update", "heating_system", params.id);
  return redirectWithFlash(request, `/anlagen/${params.id}`, { type: "success", message: "Anlage gespeichert." });
}

export default function EditSystem({ loaderData, actionData }: Route.ComponentProps) {
  const s = loaderData.system;
  return (
    <>
      <PageHeader title="Anlage bearbeiten" back={{ to: `/anlagen/${s.id}`, label: "Anlage" }} />
      <SystemForm customers={loaderData.customers} defaults={actionData?.values ?? s} errors={actionData?.errors} submitLabel="Speichern" cancelTo={`/anlagen/${s.id}`} />
    </>
  );
}
