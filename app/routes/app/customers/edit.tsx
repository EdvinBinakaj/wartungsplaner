import { data } from "react-router";

import type { Route } from "./+types/edit";
import { CustomerForm } from "~/components/app/customer-form";
import { PageHeader } from "~/components/ui/display";
import { ctx } from "~/lib/auth.server";
import { saveCustomer } from "~/lib/customers.server";
import { redirectWithFlash } from "~/lib/flash.server";
import { customerSchema, parseForm } from "~/lib/validation";

export const meta = ({ loaderData }: Route.MetaArgs) => [
  { title: `${loaderData ? `${loaderData.customer.first_name} ${loaderData.customer.last_name}` : "Kunde"} bearbeiten · Wartungsmanager` },
];

export async function loader({ params, context }: Route.LoaderArgs) {
  const { supabase } = ctx(context);
  const { data: customer } = await supabase.from("customers").select("*").eq("id", params.id).maybeSingle();
  if (!customer) throw data("Kunde nicht gefunden.", { status: 404 });
  return { customer };
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const { supabase, user } = ctx(context);
  const parsed = parseForm(customerSchema, await request.formData());
  if (!parsed.ok) return data({ errors: parsed.errors, values: parsed.values }, { status: 400 });
  const result = await saveCustomer(supabase, user, parsed.data, params.id);
  if (!result.ok) {
    return data({ errors: { [result.field ?? "_form"]: result.error, _form: result.error }, values: parsed.values }, { status: 400 });
  }
  return redirectWithFlash(request, `/kunden/${params.id}`, { type: "success", message: "Änderungen gespeichert." });
}

export default function EditCustomer({ loaderData, actionData }: Route.ComponentProps) {
  const c = loaderData.customer;
  return (
    <>
      <PageHeader title={`${c.first_name} ${c.last_name} bearbeiten`} back={{ to: `/kunden/${c.id}`, label: "Kundenakte" }} />
      <CustomerForm
        defaults={actionData?.values ?? c}
        errors={actionData?.errors}
        submitLabel="Speichern"
        cancelTo={`/kunden/${c.id}`}
        consentInfo={c}
      />
    </>
  );
}
