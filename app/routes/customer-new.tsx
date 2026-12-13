import { data, redirect } from "react-router";

import type { Route } from "./+types/customer-new";
import { CustomerForm } from "~/components/customer-form";
import { Card } from "~/components/ui";
import { createCustomer } from "~/lib/db.server";
import { parseCustomerForm } from "~/lib/forms";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Neuer Kunde · Wartungsplaner" }];
}

export async function action({ request }: Route.ActionArgs) {
  const parsed = parseCustomerForm(await request.formData());
  if (parsed.hasErrors) {
    return data({ errors: parsed.errors, values: parsed.values }, { status: 400 });
  }
  const customer = await createCustomer(parsed.input, parsed.values.lastDate || null);
  return redirect(`/kunden/${customer.id}`);
}

export default function NewCustomer({ actionData }: Route.ComponentProps) {
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-4 text-2xl font-semibold">Neuer Kunde</h1>
      <Card>
        <CustomerForm
          key={actionData ? "retry" : "new"}
          defaults={actionData?.values}
          errors={actionData?.errors}
          showLastDate
          submitLabel="Kunde anlegen"
          cancelTo="/"
        />
      </Card>
    </div>
  );
}
