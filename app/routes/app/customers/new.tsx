import { data } from "react-router";

import type { Route } from "./+types/new";
import { CustomerForm } from "~/components/app/customer-form";
import { PageHeader } from "~/components/ui/display";
import { ctx } from "~/lib/auth.server";
import { saveCustomer } from "~/lib/customers.server";
import { redirectWithFlash } from "~/lib/flash.server";
import { customerSchema, parseForm } from "~/lib/validation";

export const meta = () => [{ title: "Neuer Kunde · Wartungsmanager" }];

export async function action({ request, context }: Route.ActionArgs) {
  const { supabase, user } = ctx(context);
  const parsed = parseForm(customerSchema, await request.formData());
  if (!parsed.ok) return data({ errors: parsed.errors, values: parsed.values }, { status: 400 });
  const result = await saveCustomer(supabase, user, parsed.data);
  if (!result.ok) {
    return data(
      { errors: { [result.field ?? "_form"]: result.error, _form: result.error }, values: parsed.values },
      { status: 400 },
    );
  }
  return redirectWithFlash(request, `/kunden/${result.id}?neu=1`, { type: "success", message: "Kunde angelegt." });
}

export default function NewCustomer({ actionData }: Route.ComponentProps) {
  return (
    <>
      <PageHeader title="Neuer Kunde" back={{ to: "/kunden", label: "Kunden" }} />
      <CustomerForm
        defaults={actionData?.values ?? { is_active: true, preferred_contact_method: "email" }}
        errors={actionData?.errors}
        submitLabel="Kunde anlegen"
        cancelTo="/kunden"
      />
    </>
  );
}
