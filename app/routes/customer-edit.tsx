import { data, redirect } from "react-router";

import type { Route } from "./+types/customer-edit";
import { CustomerForm } from "~/components/customer-form";
import { Card } from "~/components/ui";
import { getCustomer, updateCustomer } from "~/lib/db.server";
import { parseCustomerForm } from "~/lib/forms";

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `${loaderData?.customer.name ?? "Kunde"} bearbeiten · Wartungsplaner` }];
}

export async function loader({ params }: Route.LoaderArgs) {
  const result = await getCustomer(params.id);
  if (!result) throw data("Kunde nicht gefunden", { status: 404 });
  return { customer: result.customer };
}

export async function action({ request, params }: Route.ActionArgs) {
  const parsed = parseCustomerForm(await request.formData());
  if (parsed.hasErrors) {
    return data({ errors: parsed.errors, values: parsed.values }, { status: 400 });
  }
  const updated = await updateCustomer(params.id, parsed.input);
  if (!updated) throw data("Kunde nicht gefunden", { status: 404 });
  return redirect(`/kunden/${params.id}`);
}

export default function EditCustomer({ loaderData, actionData }: Route.ComponentProps) {
  const { customer: c } = loaderData;
  const defaults = actionData?.values ?? {
    name: c.name,
    contactPerson: c.contactPerson,
    phone: c.phone,
    email: c.email,
    address: c.address,
    intervalMonths: String(c.intervalMonths),
    notes: c.notes,
  };

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-4 text-2xl font-semibold">{c.name} bearbeiten</h1>
      <Card>
        <CustomerForm
          key={actionData ? "retry" : "edit"}
          defaults={defaults}
          errors={actionData?.errors}
          showLastDate={false}
          submitLabel="Speichern"
          cancelTo={`/kunden/${c.id}`}
        />
      </Card>
    </div>
  );
}
