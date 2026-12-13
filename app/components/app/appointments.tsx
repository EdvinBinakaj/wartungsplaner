import { Bot, CalendarCheck2, CalendarX2, Mail, MailCheck, MapPin } from "lucide-react";
import { Link } from "react-router";

import { formatDateDE, formatTimeDE } from "../../../supabase/functions/_shared/time.ts";
import { APPOINTMENT_STATUS, CUSTOMER_RESPONSE, HEATING_TYPES, type AppointmentStatus, type HeatingType } from "~/lib/labels";
import { Badge } from "~/components/ui/display";
import { cn } from "~/components/ui/cn";
import type { AppointmentListItem } from "~/lib/types";

export function customerLabel(c: { first_name: string; last_name: string; company_name: string | null } | null | undefined) {
  if (!c) return "–";
  const person = `${c.first_name} ${c.last_name}`.trim();
  return c.company_name ? `${c.company_name}` + (person ? ` · ${person}` : "") : person;
}

export function addressLabel(
  c: { street: string | null; house_number: string | null; postal_code: string | null; city: string | null } | null | undefined,
) {
  if (!c) return "";
  return [[c.street, c.house_number].filter(Boolean).join(" "), [c.postal_code, c.city].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");
}

export function systemShort(
  s: { system_name: string | null; heating_type: string; manufacturer: string | null; model: string | null } | null | undefined,
) {
  if (!s) return "–";
  return s.system_name || [HEATING_TYPES[s.heating_type as HeatingType], s.manufacturer].filter(Boolean).join(" · ");
}

/** Termine in der Vergangenheit, die nicht erledigt sind, gelten als überfällig. */
export function effectiveStatus(a: { status: string; ends_at: string }, now = Date.now()): AppointmentStatus {
  const s = a.status as AppointmentStatus;
  if ((s === "planned" || s === "confirmed" || s === "rescheduled") && Date.parse(a.ends_at) < now) return "overdue";
  return s;
}

export function StatusBadge({ status }: { status: AppointmentStatus }) {
  const s = APPOINTMENT_STATUS[status] ?? APPOINTMENT_STATUS.planned;
  return (
    <Badge tone={s.tone} dot>
      {s.label}
    </Badge>
  );
}

export function NotifiedIcons({ a }: { a: Pick<AppointmentListItem, "customer_notified" | "customer_response" | "is_automatic" | "calendar_sync_status"> }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-gray-400">
      {a.customer_notified ? (
        <span title="Kunde benachrichtigt">
          <MailCheck className="size-4 text-emerald-600" aria-label="Kunde benachrichtigt" />
        </span>
      ) : (
        <span title="Kunde noch nicht benachrichtigt">
          <Mail className="size-4" aria-label="Kunde noch nicht benachrichtigt" />
        </span>
      )}
      {a.calendar_sync_status === "synced" && (
        <span title="In Google Kalender">
          <CalendarCheck2 className="size-4 text-emerald-600" aria-label="In Google Kalender" />
        </span>
      )}
      {a.calendar_sync_status === "failed" && (
        <span title="Google-Synchronisierung fehlgeschlagen">
          <CalendarX2 className="size-4 text-red-500" aria-label="Google-Synchronisierung fehlgeschlagen" />
        </span>
      )}
      {a.is_automatic && (
        <span title="Automatisch geplant">
          <Bot className="size-4 text-blue-500" aria-label="Automatisch geplant" />
        </span>
      )}
    </span>
  );
}

export function AppointmentList({
  items,
  showDate = true,
  compact,
}: {
  items: AppointmentListItem[];
  showDate?: boolean;
  compact?: boolean;
}) {
  return (
    <ul className="divide-y divide-gray-100">
      {items.map((a) => {
        const status = effectiveStatus(a);
        const response = a.customer_response ? CUSTOMER_RESPONSE[a.customer_response] : null;
        return (
          <li key={a.id}>
            <Link to={`/termine/${a.id}`} className={cn("flex gap-4 px-5 hover:bg-gray-50", compact ? "py-3" : "py-3.5")}>
              {showDate && (
                <div className={cn("w-14 shrink-0 rounded-lg py-1 text-center", status === "overdue" ? "bg-red-50" : "bg-gray-50")}>
                  <div className={cn("text-[11px] font-medium uppercase", status === "overdue" ? "text-red-600" : "text-gray-500")}>
                    {new Intl.DateTimeFormat("de-DE", { month: "short", timeZone: "Europe/Berlin" }).format(new Date(a.starts_at))}
                  </div>
                  <div className={cn("text-lg leading-tight font-semibold", status === "overdue" ? "text-red-700" : "text-gray-900")}>
                    {new Intl.DateTimeFormat("de-DE", { day: "numeric", timeZone: "Europe/Berlin" }).format(new Date(a.starts_at))}
                  </div>
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="truncate text-sm font-medium text-gray-900">{customerLabel(a.customers)}</span>
                  <StatusBadge status={status} />
                  {response && <Badge tone={response.tone}>{response.label}</Badge>}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-gray-500">
                  <span className="tabular-nums">
                    {showDate ? `${formatDateDE(new Date(a.starts_at))}, ` : ""}
                    {formatTimeDE(a.starts_at)}–{formatTimeDE(a.ends_at)} Uhr
                  </span>
                  {addressLabel(a.customers) && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="size-3" />
                      {addressLabel(a.customers)}
                    </span>
                  )}
                  <span>{systemShort(a.heating_systems)}</span>
                </div>
              </div>
              <div className="hidden shrink-0 items-center sm:flex">
                <NotifiedIcons a={a} />
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
