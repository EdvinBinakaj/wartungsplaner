import { useEffect, useMemo, useState } from "react";
import { Link, useRevalidator } from "react-router";

import type { Route } from "./+types/home";
import {
  Card,
  ContactButtons,
  DueText,
  IntentButton,
  StatusBadge,
  buttonClass,
  inputClass,
} from "~/components/ui";
import { listCustomers, addMaintenance, setContacted, type CustomerView } from "~/lib/db.server";
import { REMINDER_DAYS, formatDate, intervalLabel, todayISO } from "~/lib/maintenance";

export function meta({}: Route.MetaArgs) {
  return [
    { title: "Wartungsplaner" },
    { name: "description", content: "Wartungstermine im Blick – Erinnerung 14 Tage vorher." },
  ];
}

export async function loader({}: Route.LoaderArgs) {
  return { customers: await listCustomers(), today: todayISO() };
}

export async function action({ request }: Route.ActionArgs) {
  const fd = await request.formData();
  const id = String(fd.get("id") ?? "");
  switch (fd.get("intent")) {
    case "contacted":
      await setContacted(id, true);
      break;
    case "uncontacted":
      await setContacted(id, false);
      break;
    case "done":
      await addMaintenance(id, todayISO(), "");
      break;
  }
  return null;
}

export default function Home({ loaderData }: Route.ComponentProps) {
  const { customers, today } = loaderData;

  const toContact = customers.filter(
    (c) => (c.status === "overdue" || c.status === "due") && !c.contacted,
  );
  const contacted = customers.filter(
    (c) => (c.status === "overdue" || c.status === "due") && c.contacted,
  );
  const overdueCount = customers.filter((c) => c.status === "overdue").length;
  const next60 = customers.filter(
    (c) => c.status === "ok" && c.daysLeft !== null && c.daysLeft <= 60,
  ).length;

  useAutoRefresh();

  if (customers.length === 0) return <EmptyState />;

  return (
    <div className="space-y-8">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Jetzt kontaktieren" value={toContact.length} tone="amber" />
        <Stat label="Davon überfällig" value={overdueCount} tone="red" />
        <Stat label="Fällig in 60 Tagen" value={next60} tone="blue" />
        <Stat label="Kunden gesamt" value={customers.length} tone="gray" />
      </div>

      <NotificationBar toContact={toContact} today={today} />

      <section>
        <SectionTitle
          title="Jetzt kontaktieren"
          subtitle={`Wartung in den nächsten ${REMINDER_DAYS} Tagen fällig oder überfällig`}
        />
        {toContact.length === 0 ? (
          <Card>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              ✅ Alles erledigt – aktuell muss niemand kontaktiert werden.
            </p>
          </Card>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {toContact.map((c) => (
              <ReminderCard key={c.id} customer={c} />
            ))}
          </div>
        )}
      </section>

      {contacted.length > 0 && (
        <section>
          <SectionTitle
            title="Bereits informiert"
            subtitle="Kunde wurde kontaktiert – Wartung noch nicht erledigt"
          />
          <div className="grid gap-3 md:grid-cols-2">
            {contacted.map((c) => (
              <ReminderCard key={c.id} customer={c} />
            ))}
          </div>
        </section>
      )}

      <AllCustomers customers={customers} />
    </div>
  );
}

function ReminderCard({ customer: c }: { customer: CustomerView }) {
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <Link to={`/kunden/${c.id}`} className="font-semibold hover:underline">
            {c.name}
          </Link>
          {c.contactPerson && (
            <p className="text-sm text-gray-600 dark:text-gray-400">{c.contactPerson}</p>
          )}
        </div>
        <StatusBadge status={c.status} />
      </div>
      <p className="text-sm">
        <DueText daysLeft={c.daysLeft} nextDue={c.nextDue} />
        <br />
        <span className="text-gray-500">
          Letzte Wartung {formatDate(c.lastDate)} · {intervalLabel(c.intervalMonths)}
        </span>
      </p>
      {c.contacted ? (
        <p className="text-sm text-emerald-700 dark:text-emerald-400">
          ✓ Informiert am {formatDate(c.contactedAt?.slice(0, 10) ?? null)}
        </p>
      ) : (
        <ContactButtons customer={c} />
      )}
      <div className="flex flex-wrap gap-2 border-t border-gray-100 pt-3 dark:border-gray-800">
        {c.contacted ? (
          <IntentButton intent="uncontacted" label="Rückgängig" variant="ghost" fields={{ id: c.id }} />
        ) : (
          <IntentButton intent="contacted" label="✓ Als informiert markieren" fields={{ id: c.id }} />
        )}
        <IntentButton
          intent="done"
          label="Wartung heute erledigt"
          variant="primary"
          fields={{ id: c.id }}
          confirm={`Wartung für „${c.name}“ mit heutigem Datum eintragen?`}
        />
      </div>
    </Card>
  );
}

function AllCustomers({ customers }: { customers: CustomerView[] }) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter((c) =>
      [c.name, c.contactPerson, c.address, c.phone, c.email]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [customers, query]);

  return (
    <section>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <SectionTitle title="Alle Kunden" subtitle="Sortiert nach nächstem Wartungstermin" />
        <input
          type="search"
          placeholder="Suchen …"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className={`${inputClass} max-w-xs`}
          aria-label="Kunden suchen"
        />
      </div>
      <Card className="overflow-hidden p-0">
        <ul className="divide-y divide-gray-100 dark:divide-gray-800">
          {filtered.map((c) => (
            <li key={c.id}>
              <Link
                to={`/kunden/${c.id}`}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 hover:bg-gray-50 dark:hover:bg-gray-800/50"
              >
                <div className="min-w-0">
                  <p className="font-medium">{c.name}</p>
                  <p className="text-sm text-gray-500">
                    Letzte Wartung {formatDate(c.lastDate)} · {intervalLabel(c.intervalMonths)}
                  </p>
                </div>
                <div className="flex items-center gap-3 text-sm">
                  <DueText daysLeft={c.daysLeft} nextDue={c.nextDue} />
                  <StatusBadge status={c.status} />
                </div>
              </Link>
            </li>
          ))}
          {filtered.length === 0 && (
            <li className="px-4 py-6 text-center text-sm text-gray-500">Keine Treffer.</li>
          )}
        </ul>
      </Card>
    </section>
  );
}

/** Browser-Benachrichtigung (einmal pro Tag) + Kalender-Abo. */
function NotificationBar({ toContact, today }: { toContact: CustomerView[]; today: string }) {
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">(
    "unsupported",
  );

  useEffect(() => {
    if (typeof Notification === "undefined") return;
    setPermission(Notification.permission);
  }, []);

  useEffect(() => {
    if (permission !== "granted" || toContact.length === 0) return;
    const key = `wartung-benachrichtigt-${today}`;
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, "1");
    } catch {
      // Ohne Speicher trotzdem benachrichtigen.
    }
    const names = toContact.slice(0, 3).map((c) => c.name).join(", ");
    const more = toContact.length > 3 ? ` und ${toContact.length - 3} weitere` : "";
    new Notification(`${toContact.length} Wartung(en) stehen an`, {
      body: `Bitte kontaktieren: ${names}${more}`,
      tag: "wartung",
    });
  }, [permission, toContact, today]);

  async function enable() {
    setPermission(await Notification.requestPermission());
  }

  return (
    <Card className="flex flex-wrap items-center justify-between gap-3 bg-blue-50/60 dark:bg-blue-950/30">
      <div className="text-sm">
        <p className="font-medium">Automatisch erinnert werden</p>
        <p className="text-gray-600 dark:text-gray-400">
          Kalender abonnieren: Jeder Wartungstermin erscheint im Handy-Kalender – mit Erinnerung{" "}
          {REMINDER_DAYS} Tage vorher.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <a href="/kalender.ics" className={buttonClass("secondary")} download>
          📅 Kalender (.ics)
        </a>
        {permission === "default" && (
          <button type="button" onClick={enable} className={buttonClass("secondary")}>
            🔔 Browser-Hinweise an
          </button>
        )}
        {permission === "granted" && (
          <span className="self-center text-sm text-emerald-700 dark:text-emerald-400">
            🔔 Browser-Hinweise aktiv
          </span>
        )}
      </div>
    </Card>
  );
}

/** Daten stündlich neu laden, falls die App den ganzen Tag offen ist. */
function useAutoRefresh() {
  const { revalidate } = useRevalidator();
  useEffect(() => {
    const t = setInterval(() => revalidate(), 60 * 60 * 1000);
    return () => clearInterval(t);
  }, [revalidate]);
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "amber" | "red" | "blue" | "gray";
}) {
  const tones = {
    amber: "text-amber-600 dark:text-amber-400",
    red: "text-red-600 dark:text-red-400",
    blue: "text-blue-600 dark:text-blue-400",
    gray: "text-gray-900 dark:text-gray-100",
  };
  return (
    <Card>
      <p className="text-sm text-gray-600 dark:text-gray-400">{label}</p>
      <p className={`mt-1 text-3xl font-semibold tabular-nums ${tones[tone]}`}>{value}</p>
    </Card>
  );
}

function SectionTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="mb-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      {subtitle && <p className="text-sm text-gray-500">{subtitle}</p>}
    </div>
  );
}

function EmptyState() {
  return (
    <Card className="mx-auto max-w-lg py-10 text-center">
      <p className="text-4xl" aria-hidden>
        🔧
      </p>
      <h1 className="mt-3 text-xl font-semibold">Willkommen im Wartungsplaner</h1>
      <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
        Trag deine Kunden mit dem Datum der letzten Wartung ein. Die App berechnet den nächsten
        Termin und zeigt dir {REMINDER_DAYS} Tage vorher, wen du kontaktieren solltest.
      </p>
      <Link to="/kunden/neu" className={buttonClass("primary", "mt-5")}>
        Ersten Kunden anlegen
      </Link>
    </Card>
  );
}
