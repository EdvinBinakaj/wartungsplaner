import { data, Form, Link, redirect, useNavigation } from "react-router";

import type { Route } from "./+types/customer-detail";
import {
  Card,
  ContactButtons,
  DueText,
  Field,
  IntentButton,
  StatusBadge,
  buttonClass,
  inputClass,
} from "~/components/ui";
import {
  addMaintenance,
  deleteCustomer,
  deleteMaintenance,
  getCustomer,
  setContacted,
} from "~/lib/db.server";
import {
  formatDate,
  intervalLabel,
  isISODate,
  reminderMessage,
  todayISO,
} from "~/lib/maintenance";

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `${loaderData?.customer.name ?? "Kunde"} · Wartungsplaner` }];
}

export async function loader({ params }: Route.LoaderArgs) {
  const result = await getCustomer(params.id);
  if (!result) throw data("Kunde nicht gefunden", { status: 404 });
  return { ...result, today: todayISO() };
}

export async function action({ request, params }: Route.ActionArgs) {
  const fd = await request.formData();
  const intent = fd.get("intent");

  switch (intent) {
    case "addMaintenance": {
      const date = String(fd.get("date") ?? "");
      const notes = String(fd.get("notes") ?? "").trim();
      if (!isISODate(date)) {
        return data({ error: "Bitte ein gültiges Datum angeben." }, { status: 400 });
      }
      if (date > todayISO()) {
        return data({ error: "Das Datum darf nicht in der Zukunft liegen." }, { status: 400 });
      }
      await addMaintenance(params.id, date, notes);
      return { ok: true as const };
    }
    case "deleteMaintenance":
      await deleteMaintenance(params.id, String(fd.get("maintenanceId")));
      return null;
    case "contacted":
      await setContacted(params.id, true);
      return null;
    case "uncontacted":
      await setContacted(params.id, false);
      return null;
    case "deleteCustomer":
      await deleteCustomer(params.id);
      return redirect("/");
  }
  throw data("Unbekannte Aktion", { status: 400 });
}

export default function CustomerDetail({ loaderData, actionData }: Route.ComponentProps) {
  const { customer: c, maintenances, today } = loaderData;
  const navigation = useNavigation();
  const saving = navigation.formData?.get("intent") === "addMaintenance";
  const error = actionData && "error" in actionData ? actionData.error : null;

  return (
    <div className="space-y-6">
      <div>
        <Link to="/" className="text-sm text-blue-600 hover:underline">
          ← Übersicht
        </Link>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold">{c.name}</h1>
            <StatusBadge status={c.status} />
          </div>
          <div className="flex gap-2">
            <Link to={`/kunden/${c.id}/bearbeiten`} className={buttonClass("secondary")}>
              Bearbeiten
            </Link>
            <IntentButton
              intent="deleteCustomer"
              label="Löschen"
              variant="ghost"
              confirm={`„${c.name}“ und alle Wartungen endgültig löschen?`}
            />
          </div>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="space-y-3">
          <h2 className="font-semibold">Nächste Wartung</h2>
          <p className="text-lg">
            <DueText daysLeft={c.daysLeft} nextDue={c.nextDue} />
          </p>
          <p className="text-sm text-gray-500">
            Letzte Wartung {formatDate(c.lastDate)} · Intervall {intervalLabel(c.intervalMonths)}
          </p>
          {c.nextDue && (
            <>
              <ContactButtons customer={c} />
              <details className="text-sm">
                <summary className="cursor-pointer text-gray-600 dark:text-gray-400">
                  Nachrichtentext ansehen
                </summary>
                <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-gray-50 p-3 font-sans dark:bg-gray-800">
                  {reminderMessage(c.name, c.contactPerson, c.nextDue)}
                </pre>
              </details>
              <div className="flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3 dark:border-gray-800">
                {c.contacted ? (
                  <>
                    <span className="text-sm text-emerald-700 dark:text-emerald-400">
                      ✓ Informiert am {formatDate(c.contactedAt?.slice(0, 10) ?? null)}
                    </span>
                    <IntentButton intent="uncontacted" label="Rückgängig" variant="ghost" />
                  </>
                ) : (
                  <IntentButton intent="contacted" label="✓ Als informiert markieren" />
                )}
              </div>
            </>
          )}
        </Card>

        <Card className="space-y-2 text-sm">
          <h2 className="font-semibold">Kontakt</h2>
          <Info label="Ansprechpartner" value={c.contactPerson} />
          <Info label="Telefon" value={c.phone} />
          <Info label="E-Mail" value={c.email} />
          <Info label="Adresse" value={c.address} />
          {c.notes && (
            <div>
              <p className="text-gray-500">Notizen</p>
              <p className="whitespace-pre-wrap">{c.notes}</p>
            </div>
          )}
        </Card>
      </div>

      <Card className="space-y-4">
        <h2 className="font-semibold">Wartung eintragen</h2>
        <Form
          method="post"
          className="grid gap-3 sm:grid-cols-[180px_1fr_auto] sm:items-end"
          key={actionData && "ok" in actionData ? maintenances.length : "form"}
        >
          <Field label="Datum" name="date">
            <input
              id="date"
              name="date"
              type="date"
              required
              max={today}
              defaultValue={today}
              className={inputClass}
            />
          </Field>
          <Field label="Notiz (optional)" name="notes">
            <input id="notes" name="notes" placeholder="z.B. Filter getauscht" className={inputClass} />
          </Field>
          <button
            type="submit"
            name="intent"
            value="addMaintenance"
            disabled={saving}
            className={buttonClass("primary")}
          >
            {saving ? "Speichern …" : "Eintragen"}
          </button>
        </Form>
        {error && <p className="text-sm text-red-600">{error}</p>}

        <div>
          <h3 className="mb-2 text-sm font-medium text-gray-600 dark:text-gray-400">Verlauf</h3>
          {maintenances.length === 0 ? (
            <p className="text-sm text-gray-500">Noch keine Wartung eingetragen.</p>
          ) : (
            <ul className="divide-y divide-gray-100 dark:divide-gray-800">
              {maintenances.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <div>
                    <span className="font-medium tabular-nums">{formatDate(m.date)}</span>
                    {m.notes && <span className="text-gray-600 dark:text-gray-400"> · {m.notes}</span>}
                  </div>
                  <IntentButton
                    intent="deleteMaintenance"
                    label="Entfernen"
                    variant="ghost"
                    fields={{ maintenanceId: m.id }}
                    confirm={`Wartung vom ${formatDate(m.date)} entfernen?`}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-gray-500">{label}</span>
      <span className="text-right break-all">{value || "–"}</span>
    </div>
  );
}
