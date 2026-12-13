import {
  Bell,
  CalendarDays,
  ClipboardList,
  FileText,
  Flame,
  History,
  ImageIcon,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Plus,
  StickyNote,
  Trash2,
  User,
} from "lucide-react";
import { data, Link } from "react-router";

import type { Route } from "./+types/detail";
import { AppointmentList, addressLabel, systemShort } from "~/components/app/appointments";
import { FileSection } from "~/components/app/files";
import { ButtonLink } from "~/components/ui/button";
import { Badge, Card, CardHeader, DescriptionList, EmptyState, PageHeader } from "~/components/ui/display";
import { ConfirmAction } from "~/components/ui/interactive";
import { ctx } from "~/lib/auth.server";
import { deleteCustomer } from "~/lib/customers.server";
import { handleFileIntent, withSignedUrls, type AttachmentRow } from "~/lib/files.server";
import { dataWithFlash, redirectWithFlash } from "~/lib/flash.server";
import { CHANNELS, HEATING_TYPES, NOTIFICATION_STATUS, intervalLabel, type HeatingType } from "~/lib/labels";
import { APPOINTMENT_LIST_SELECT } from "~/lib/queries.server";
import type { AppointmentListItem } from "~/lib/types";
import { formatDateDE, formatDateTimeDE } from "../../../../supabase/functions/_shared/time.ts";

export const meta = ({ loaderData }: Route.MetaArgs) => [
  { title: `${loaderData ? `${loaderData.customer.first_name} ${loaderData.customer.last_name}` : "Kunde"} · Wartungsmanager` },
];

export async function loader({ params, context }: Route.LoaderArgs) {
  const { supabase } = ctx(context);
  const id = params.id;
  const { data: customer } = await supabase.from("customers").select("*").eq("id", id).maybeSingle();
  if (!customer) throw data("Kunde nicht gefunden.", { status: 404 });

  const [systems, plans, appointments, reports, files, logs] = await Promise.all([
    supabase.from("heating_systems").select("*").eq("customer_id", id).order("created_at"),
    supabase.from("maintenance_plans").select("*").eq("customer_id", id).order("next_due_date"),
    supabase.from("appointments").select(APPOINTMENT_LIST_SELECT).eq("customer_id", id).order("starts_at", { ascending: false }),
    supabase.from("maintenance_reports").select("id, performed_at, technician_name, detected_defects, heating_system_id, appointment_id").eq("customer_id", id).order("performed_at", { ascending: false }),
    supabase.from("attachments").select("*").eq("customer_id", id).order("created_at", { ascending: false }),
    supabase.from("notification_logs").select("id, channel, recipient_type, event_type, subject, status, error_message, created_at, sent_at, recipient").eq("customer_id", id).eq("recipient_type", "customer").order("created_at", { ascending: false }).limit(30),
  ]);
  const all = (appointments.data ?? []) as unknown as AppointmentListItem[];
  const now = Date.now();
  return {
    customer,
    systems: systems.data ?? [],
    plans: plans.data ?? [],
    upcoming: all.filter((a) => !["completed", "cancelled"].includes(a.status) && Date.parse(a.ends_at) >= now).reverse(),
    past: all.filter((a) => a.status === "completed" || a.status === "cancelled" || Date.parse(a.ends_at) < now),
    reports: reports.data ?? [],
    files: await withSignedUrls(supabase, (files.data ?? []) as AttachmentRow[]),
    logs: logs.data ?? [],
  };
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const { supabase, user } = ctx(context);
  const fd = await request.formData();
  if (fd.get("intent") === "delete") {
    const r = await deleteCustomer(supabase, user, params.id);
    if (!r.ok) return dataWithFlash(request, { ok: false, message: r.error }, { type: "error", message: r.error });
    return redirectWithFlash(request, "/kunden", { type: "success", message: "Kunde und alle zugehörigen Daten wurden gelöscht." });
  }
  const fileResult = await handleFileIntent(supabase, user, fd, { customer_id: params.id });
  if (fileResult) return fileResult;
  throw data("Unbekannte Aktion", { status: 400 });
}

const SECTIONS = [
  ["kontakt", "Kontakt"],
  ["anlagen", "Anlagen"],
  ["termine", "Termine"],
  ["historie", "Historie"],
  ["protokolle", "Protokolle"],
  ["dateien", "Fotos & Dokumente"],
  ["nachrichten", "Nachrichten"],
  ["notizen", "Notizen"],
] as const;

export default function CustomerDetail({ loaderData: d }: Route.ComponentProps) {
  const c = d.customer;
  const name = `${c.first_name} ${c.last_name}`;
  const consent = (k: "email" | "sms" | "whatsapp") =>
    c[`${k}_consent`] ? (
      <Badge tone="green">Ja · {formatDateDE(c[`${k}_consent_at`] ? new Date(c[`${k}_consent_at`]) : null)}</Badge>
    ) : (
      <Badge>Nein</Badge>
    );

  return (
    <>
      <PageHeader
        back={{ to: "/kunden", label: "Kunden" }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {name}
            {!c.is_active && <Badge>inaktiv</Badge>}
          </span>
        }
        description={[c.company_name, c.customer_number && `Kundennr. ${c.customer_number}`].filter(Boolean).join(" · ")}
        actions={
          <>
            <ButtonLink to={`/termine/neu?kunde=${c.id}`} variant="primary" icon={<Plus className="size-4" />}>
              Wartung planen
            </ButtonLink>
            <ButtonLink to={`/kunden/${c.id}/bearbeiten`} icon={<Pencil className="size-4" />}>
              Bearbeiten
            </ButtonLink>
            <ConfirmAction
              intent="delete"
              label="Löschen"
              icon={<Trash2 className="size-4" />}
              title={`${name} löschen?`}
              description="Kunde, Heizungsanlagen, Wartungspläne, Termine, Protokolle, Fotos und Dokumente werden endgültig gelöscht. Dies kann nicht rückgängig gemacht werden."
              confirmLabel="Endgültig löschen"
            />
          </>
        }
      />

      <nav className="sticky top-16 z-10 -mx-4 mb-6 flex gap-1 overflow-x-auto border-b border-gray-200 bg-gray-50/95 px-4 py-2 backdrop-blur sm:-mx-6 sm:px-6" aria-label="Bereiche der Kundenakte">
        {SECTIONS.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="rounded-md px-2.5 py-1 text-sm whitespace-nowrap text-gray-600 hover:bg-white hover:text-gray-900">
            {label}
          </a>
        ))}
      </nav>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <section id="anlagen" className="scroll-mt-32">
            <Card padded={false}>
              <CardHeader
                icon={Flame}
                title="Heizungsanlagen"
                action={<ButtonLink to={`/anlagen/neu?kunde=${c.id}`} size="sm" icon={<Plus className="size-4" />}>Anlage</ButtonLink>}
              />
              {d.systems.length === 0 ? (
                <EmptyState compact icon={Flame} title="Noch keine Anlage" description="Fügen Sie die Heizungsanlage des Kunden hinzu, um Wartungen zu planen." />
              ) : (
                <ul className="divide-y divide-gray-100">
                  {d.systems.map((s) => {
                    const plan = d.plans.find((p) => p.heating_system_id === s.id && p.is_active);
                    return (
                      <li key={s.id}>
                        <Link to={`/anlagen/${s.id}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 hover:bg-gray-50">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-gray-900">
                              {s.system_name || HEATING_TYPES[s.heating_type as HeatingType]}
                              {!s.is_active && <span className="ml-2 text-xs text-gray-400">inaktiv</span>}
                            </p>
                            <p className="text-xs text-gray-500">
                              {[HEATING_TYPES[s.heating_type as HeatingType], s.manufacturer, s.model, s.rated_power_kw && `${s.rated_power_kw} kW`].filter(Boolean).join(" · ")}
                            </p>
                          </div>
                          {plan ? (
                            <div className="text-right text-xs">
                              <p className="text-gray-500">{intervalLabel(plan.interval_months)}</p>
                              <p className="font-medium text-gray-900">fällig {formatDateDE(plan.next_due_date)}</p>
                            </div>
                          ) : (
                            <Badge tone="amber">Kein Wartungsplan</Badge>
                          )}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          </section>

          <section id="termine" className="scroll-mt-32">
            <Card padded={false}>
              <CardHeader icon={CalendarDays} title="Anstehende Wartungen" />
              {d.upcoming.length ? <AppointmentList items={d.upcoming} /> : <EmptyState compact icon={CalendarDays} title="Keine anstehenden Termine" />}
            </Card>
          </section>

          <section id="historie" className="scroll-mt-32">
            <Card padded={false}>
              <CardHeader icon={History} title="Vergangene Wartungen & Historie" description={`${d.past.length} Einträge`} />
              {d.past.length ? <AppointmentList items={d.past} /> : <EmptyState compact icon={History} title="Noch keine Historie" />}
            </Card>
          </section>

          <section id="protokolle" className="scroll-mt-32">
            <Card padded={false}>
              <CardHeader icon={FileText} title="Wartungsprotokolle" />
              {d.reports.length === 0 ? (
                <EmptyState compact icon={ClipboardList} title="Noch keine Protokolle" />
              ) : (
                <ul className="divide-y divide-gray-100">
                  {d.reports.map((r) => (
                    <li key={r.id} className="flex items-center justify-between gap-3 px-5 py-3">
                      <Link to={`/protokolle/${r.id}`} className="min-w-0 hover:text-blue-700">
                        <p className="text-sm font-medium">Wartung vom {formatDateDE(new Date(r.performed_at))}</p>
                        <p className="truncate text-xs text-gray-500">
                          {systemShort(d.systems.find((s) => s.id === r.heating_system_id))}
                          {r.technician_name && ` · ${r.technician_name}`}
                          {r.detected_defects && " · Mängel festgestellt"}
                        </p>
                      </Link>
                      <a href={`/protokolle/${r.id}/pdf`} target="_blank" rel="noreferrer" className="text-sm font-medium text-blue-600 hover:underline">
                        PDF
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </section>

          <section id="dateien" className="scroll-mt-32">
            <Card padded={false}>
              <CardHeader icon={ImageIcon} title="Fotos & Dokumente" />
              <div className="p-5">
                <FileSection files={d.files} />
              </div>
            </Card>
          </section>

          <section id="nachrichten" className="scroll-mt-32">
            <Card padded={false}>
              <CardHeader icon={Bell} title="Benachrichtigungsverlauf" />
              {d.logs.length === 0 ? (
                <EmptyState compact icon={Bell} title="Noch keine Nachrichten" />
              ) : (
                <ul className="divide-y divide-gray-100">
                  {d.logs.map((l) => (
                    <li key={l.id} className="flex flex-wrap items-start justify-between gap-2 px-5 py-3 text-sm">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-gray-900">{l.subject}</p>
                        <p className="text-xs text-gray-500">
                          {CHANNELS[l.channel as keyof typeof CHANNELS]} an {l.recipient} · {formatDateTimeDE(l.sent_at ?? l.created_at)}
                        </p>
                        {l.error_message && <p className="mt-1 text-xs text-red-600">{l.error_message}</p>}
                      </div>
                      <Badge tone={NOTIFICATION_STATUS[l.status]?.tone ?? "gray"}>{NOTIFICATION_STATUS[l.status]?.label ?? l.status}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </section>
        </div>

        <div className="space-y-6">
          <section id="kontakt" className="scroll-mt-32 space-y-6">
            <Card padded={false}>
              <CardHeader icon={User} title="Kontaktdaten" />
              <div className="space-y-2 px-5 py-4 text-sm">
                {c.email && (
                  <a href={`mailto:${c.email}`} className="flex items-center gap-2 text-gray-700 hover:text-blue-700">
                    <Mail className="size-4 text-gray-400" /> {c.email}
                  </a>
                )}
                {c.phone && (
                  <a href={`tel:${c.phone}`} className="flex items-center gap-2 text-gray-700 hover:text-blue-700">
                    <Phone className="size-4 text-gray-400" /> {c.phone}
                  </a>
                )}
                {c.mobile_phone && (
                  <a href={`tel:${c.mobile_phone}`} className="flex items-center gap-2 text-gray-700 hover:text-blue-700">
                    <Phone className="size-4 text-gray-400" /> {c.mobile_phone} <span className="text-xs text-gray-400">mobil</span>
                  </a>
                )}
                {!c.email && !c.phone && !c.mobile_phone && <p className="text-gray-400">Keine Kontaktdaten</p>}
              </div>
            </Card>
            <Card padded={false}>
              <CardHeader icon={MapPin} title="Adresse" />
              <div className="px-5 py-4 text-sm text-gray-700">
                {addressLabel(c) ? (
                  <>
                    <p>{[c.street, c.house_number].filter(Boolean).join(" ")}</p>
                    <p>{[c.postal_code, c.city].filter(Boolean).join(" ")}</p>
                    <p className="text-gray-500">{c.country}</p>
                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addressLabel(c))}`}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-2 inline-flex text-sm text-blue-600 hover:underline"
                    >
                      Route planen
                    </a>
                  </>
                ) : (
                  <p className="text-gray-400">Keine Adresse</p>
                )}
              </div>
            </Card>
            <Card padded={false}>
              <CardHeader icon={Bell} title="Kommunikation" />
              <div className="px-5 py-2">
                <DescriptionList
                  items={[
                    ["Bevorzugt", CHANNELS[c.preferred_contact_method as keyof typeof CHANNELS] ?? "E-Mail"],
                    ["E-Mail", consent("email")],
                    ["SMS", consent("sms")],
                    ["WhatsApp", consent("whatsapp")],
                  ]}
                />
              </div>
            </Card>
          </section>
          <section id="notizen" className="scroll-mt-32">
            <Card padded={false}>
              <CardHeader icon={StickyNote} title="Interne Notizen" action={<ButtonLink to={`/kunden/${c.id}/bearbeiten`} size="sm" variant="ghost">Bearbeiten</ButtonLink>} />
              <p className="px-5 py-4 text-sm whitespace-pre-wrap text-gray-700">{c.notes || <span className="text-gray-400">Keine Notizen</span>}</p>
            </Card>
          </section>
        </div>
      </div>
    </>
  );
}
