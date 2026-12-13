import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Form, Link, useSearchParams } from "react-router";

import type { Route } from "./+types/calendar";
import { customerLabel, effectiveStatus, systemShort } from "~/components/app/appointments";
import { ButtonLink } from "~/components/ui/button";
import { Card, PageHeader, toneBlock, toneDot } from "~/components/ui/display";
import { inputClass } from "~/components/ui/form";
import { cn } from "~/components/ui/cn";
import { ctx } from "~/lib/auth.server";
import { APPOINTMENT_STATUS, type AppointmentStatus } from "~/lib/labels";
import { APPOINTMENT_LIST_SELECT, customerOptions } from "~/lib/queries.server";
import type { AppointmentListItem } from "~/lib/types";
import { holidayName } from "../../../supabase/functions/_shared/scheduling.ts";
import {
  addDays,
  formatTimeDE,
  isISODate,
  todayInTz,
  weekdayOf,
  zonedParts,
  zonedToUtc,
} from "../../../supabase/functions/_shared/time.ts";

export const meta = () => [{ title: "Wartungskalender · Wartungsmanager" }];

type View = "tag" | "woche" | "monat";
const DAY_START = 6;
const DAY_END = 20;
const HOUR_PX = 48;
const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const WD_SHORT = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

function mondayOf(date: string) {
  const wd = weekdayOf(date);
  return addDays(date, wd === 0 ? -6 : 1 - wd);
}

function range(view: View, date: string) {
  if (view === "tag") return { from: date, to: date, prev: addDays(date, -1), next: addDays(date, 1) };
  if (view === "woche") {
    const from = mondayOf(date);
    return { from, to: addDays(from, 6), prev: addDays(date, -7), next: addDays(date, 7) };
  }
  const first = `${date.slice(0, 7)}-01`;
  const from = mondayOf(first);
  const nextMonth = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7), 1)).toISOString().slice(0, 10);
  const prevMonth = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 2, 1)).toISOString().slice(0, 10);
  const lastDay = addDays(nextMonth, -1);
  const lastWd = weekdayOf(lastDay);
  return { from, to: addDays(lastDay, lastWd === 0 ? 0 : 7 - lastWd), prev: prevMonth, next: nextMonth };
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const { supabase } = ctx(context);
  const url = new URL(request.url);
  const view = (["tag", "woche", "monat"].includes(url.searchParams.get("ansicht") ?? "") ? url.searchParams.get("ansicht") : "woche") as View;
  const today = todayInTz();
  const dateParam = url.searchParams.get("datum");
  const date = isISODate(dateParam) ? dateParam : today;
  const status = url.searchParams.get("status") ?? "";
  const customer = url.searchParams.get("kunde") ?? "";
  const r = range(view, date);

  let q = supabase
    .from("appointments")
    .select(APPOINTMENT_LIST_SELECT)
    .gte("starts_at", zonedToUtc(r.from, "00:00").toISOString())
    .lt("starts_at", zonedToUtc(addDays(r.to, 1), "00:00").toISOString())
    .order("starts_at");
  if (status === "offen") q = q.not("status", "in", "(completed,cancelled)");
  else if (status) q = q.eq("status", status);
  else q = q.neq("status", "cancelled");
  if (customer) q = q.eq("customer_id", customer);

  const [{ data: appts }, { data: blocked }, customers] = await Promise.all([
    q,
    supabase
      .from("blocked_times")
      .select("id, title, starts_at, ends_at")
      .lt("starts_at", zonedToUtc(addDays(r.to, 1), "00:00").toISOString())
      .gt("ends_at", zonedToUtc(r.from, "00:00").toISOString()),
    customerOptions(supabase),
  ]);

  const items = ((appts ?? []) as unknown as AppointmentListItem[]).map((a) => {
    const s = zonedParts(new Date(a.starts_at));
    const e = zonedParts(new Date(a.ends_at));
    return { ...a, day: s.date, startMin: s.minutes, endMin: e.date === s.date ? e.minutes : 24 * 60, eff: effectiveStatus(a) };
  });
  const days: string[] = [];
  for (let d = r.from; d <= r.to; d = addDays(d, 1)) days.push(d);
  return {
    view,
    date,
    today,
    range: r,
    days: days.map((d) => ({ date: d, holiday: holidayName(d) ?? null })),
    items,
    blocked: (blocked ?? []).map((b) => ({ ...b, s: zonedParts(new Date(b.starts_at)), e: zonedParts(new Date(b.ends_at)) })),
    customers,
  };
}

function title(view: View, date: string, from: string, to: string) {
  const d = (iso: string) => `${+iso.slice(8, 10)}. ${MONTHS[+iso.slice(5, 7) - 1]}`;
  if (view === "tag") return `${WD_SHORT[weekdayOf(date)]}, ${d(date)} ${date.slice(0, 4)}`;
  if (view === "woche") return `${d(from)} – ${d(to)} ${to.slice(0, 4)}`;
  return `${MONTHS[+date.slice(5, 7) - 1]} ${date.slice(0, 4)}`;
}

type Item = Route.ComponentProps["loaderData"]["items"][number];

function EventBlock({ a, compact }: { a: Item; compact?: boolean }) {
  const tone = APPOINTMENT_STATUS[a.eff as AppointmentStatus]?.tone ?? "gray";
  return (
    <Link
      to={`/termine/${a.id}`}
      className={cn("block h-full overflow-hidden rounded-md border-l-4 px-2 py-1 text-xs leading-tight shadow-sm hover:brightness-95", toneBlock[tone])}
      title={`${formatTimeDE(a.starts_at)} ${customerLabel(a.customers)} – ${APPOINTMENT_STATUS[a.eff as AppointmentStatus]?.label}`}
    >
      <span className="font-semibold">{formatTimeDE(a.starts_at)}</span> <span className="font-medium">{customerLabel(a.customers)}</span>
      {!compact && <span className="block truncate opacity-80">{systemShort(a.heating_systems)}</span>}
      {!compact && a.customers?.city && <span className="block truncate opacity-70">{a.customers.city}</span>}
    </Link>
  );
}

function TimeGrid({ days, items, blocked, today }: { days: Array<{ date: string; holiday: string | null }>; items: Item[]; blocked: Route.ComponentProps["loaderData"]["blocked"]; today: string }) {
  const hours = Array.from({ length: DAY_END - DAY_START }, (_, i) => DAY_START + i);
  const clamp = (m: number) => Math.min(Math.max(m, DAY_START * 60), DAY_END * 60);
  const top = (m: number) => ((clamp(m) - DAY_START * 60) / 60) * HOUR_PX;
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[640px]" style={{ display: "grid", gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(0, 1fr))` }}>
        <div className="sticky top-0 z-10 border-b border-gray-200 bg-white" />
        {days.map((d) => (
          <div key={d.date} className={cn("sticky top-0 z-10 border-b border-l border-gray-200 bg-white px-2 py-2 text-center", d.date === today && "bg-blue-50")}>
            <Link to={`?ansicht=tag&datum=${d.date}`} className="text-sm font-medium hover:text-blue-700">
              {WD_SHORT[weekdayOf(d.date)]} {+d.date.slice(8, 10)}.
            </Link>
            {d.holiday && <div className="truncate text-[11px] text-red-600">{d.holiday}</div>}
          </div>
        ))}
        <div className="relative" style={{ height: hours.length * HOUR_PX }}>
          {hours.map((h) => (
            <div key={h} className="absolute right-2 text-[11px] text-gray-400" style={{ top: (h - DAY_START) * HOUR_PX - 6 }}>
              {String(h).padStart(2, "0")}:00
            </div>
          ))}
        </div>
        {days.map((d) => {
          const dayItems = items.filter((a) => a.day === d.date);
          // einfache Spaltenaufteilung bei Überschneidungen
          const cols: Item[][] = [];
          for (const a of dayItems) {
            const col = cols.find((c) => c[c.length - 1].endMin <= a.startMin);
            if (col) col.push(a);
            else cols.push([a]);
          }
          return (
            <div key={d.date} className={cn("relative border-l border-gray-200", (d.holiday || [0, 6].includes(weekdayOf(d.date))) && "bg-gray-50", d.date === today && "bg-blue-50/40")} style={{ height: hours.length * HOUR_PX }}>
              {hours.map((h) => (
                <Link
                  key={h}
                  to={`/termine/neu?datum=${d.date}&zeit=${String(h).padStart(2, "0")}:00`}
                  className="absolute inset-x-0 border-t border-gray-100 hover:bg-blue-50/60"
                  style={{ top: (h - DAY_START) * HOUR_PX, height: HOUR_PX }}
                  aria-label={`Neuer Termin ${d.date} ${h}:00`}
                />
              ))}
              {blocked
                .filter((b) => b.s.date <= d.date && b.e.date >= d.date)
                .map((b) => {
                  const s = b.s.date < d.date ? 0 : b.s.minutes;
                  const e = b.e.date > d.date ? 24 * 60 : b.e.minutes;
                  return (
                    <div
                      key={b.id}
                      className="pointer-events-none absolute inset-x-0 bg-[repeating-linear-gradient(45deg,#e5e7eb_0,#e5e7eb_4px,transparent_4px,transparent_8px)] px-1 text-[11px] text-gray-500"
                      style={{ top: top(s), height: Math.max(top(e) - top(s), 12) }}
                    >
                      {b.title}
                    </div>
                  );
                })}
              {cols.map((col, ci) =>
                col.map((a) => (
                  <div
                    key={a.id}
                    className="absolute p-0.5"
                    style={{
                      top: top(a.startMin),
                      height: Math.max(top(a.endMin) - top(a.startMin), 22),
                      left: `${(ci / cols.length) * 100}%`,
                      width: `${100 / cols.length}%`,
                    }}
                  >
                    <EventBlock a={a} compact={a.endMin - a.startMin < 60} />
                  </div>
                )),
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function MonthGrid({ days, items, month, today }: { days: Array<{ date: string; holiday: string | null }>; items: Item[]; month: string; today: string }) {
  return (
    <div className="grid grid-cols-7">
      {[1, 2, 3, 4, 5, 6, 0].map((wd) => (
        <div key={wd} className="border-b border-gray-200 py-2 text-center text-xs font-medium text-gray-500">
          {WD_SHORT[wd]}
        </div>
      ))}
      {days.map((d) => {
        const list = items.filter((a) => a.day === d.date);
        return (
          <div key={d.date} className={cn("min-h-24 border-b border-l border-gray-100 p-1 sm:min-h-28", d.date.slice(0, 7) !== month && "bg-gray-50 text-gray-400", d.date === today && "bg-blue-50")}>
            <div className="flex items-center justify-between px-1">
              <Link to={`?ansicht=tag&datum=${d.date}`} className={cn("text-xs font-medium hover:text-blue-700", d.date === today && "rounded-full bg-blue-600 px-1.5 text-white")}>
                {+d.date.slice(8, 10)}
              </Link>
              {d.holiday && <span className="truncate text-[10px] text-red-600" title={d.holiday}>{d.holiday}</span>}
            </div>
            <ul className="mt-1 space-y-0.5">
              {list.slice(0, 3).map((a) => (
                <li key={a.id}>
                  <Link to={`/termine/${a.id}`} className="flex items-center gap-1 truncate rounded px-1 text-[11px] hover:bg-gray-100">
                    <span className={cn("size-1.5 shrink-0 rounded-full", toneDot[APPOINTMENT_STATUS[a.eff as AppointmentStatus]?.tone ?? "gray"])} />
                    <span className="hidden sm:inline">{formatTimeDE(a.starts_at)}</span>
                    <span className="truncate">{a.customers?.last_name}</span>
                  </Link>
                </li>
              ))}
              {list.length > 3 && (
                <li>
                  <Link to={`?ansicht=tag&datum=${d.date}`} className="px-1 text-[11px] text-blue-600">
                    +{list.length - 3} weitere
                  </Link>
                </li>
              )}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

export default function Calendar({ loaderData: d }: Route.ComponentProps) {
  const [params] = useSearchParams();
  const link = (patch: Record<string, string>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) p.set(k, v);
    return `?${p}`;
  };
  return (
    <>
      <PageHeader
        title="Wartungskalender"
        actions={
          <ButtonLink to={`/termine/neu?datum=${d.date >= d.today ? d.date : d.today}`} variant="primary" icon={<Plus className="size-4" />}>
            Neue Wartung
          </ButtonLink>
        }
      />
      <Card padded={false}>
        <div className="flex flex-col gap-3 border-b border-gray-100 p-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-2">
            <Link to={link({ datum: d.range.prev })} className="rounded-lg border border-gray-300 p-1.5 hover:bg-gray-50" aria-label="Zurück">
              <ChevronLeft className="size-4" />
            </Link>
            <Link to={link({ datum: d.today })} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium hover:bg-gray-50">
              Heute
            </Link>
            <Link to={link({ datum: d.range.next })} className="rounded-lg border border-gray-300 p-1.5 hover:bg-gray-50" aria-label="Weiter">
              <ChevronRight className="size-4" />
            </Link>
            <h2 className="ml-2 text-base font-semibold">{title(d.view, d.date, d.range.from, d.range.to)}</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Form method="get" className="flex gap-2" onChange={(e) => e.currentTarget.requestSubmit()}>
              <input type="hidden" name="ansicht" value={d.view} />
              <input type="hidden" name="datum" value={d.date} />
              <select name="kunde" defaultValue={params.get("kunde") ?? ""} className={cn(inputClass, "w-40 py-1.5")} aria-label="Kunde filtern">
                <option value="">Alle Kunden</option>
                {d.customers.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
              <select name="status" defaultValue={params.get("status") ?? ""} className={cn(inputClass, "w-40 py-1.5")} aria-label="Status filtern">
                <option value="">Alle (ohne abgesagt)</option>
                <option value="offen">Nur offene</option>
                {Object.entries(APPOINTMENT_STATUS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </Form>
            <div className="inline-flex rounded-lg border border-gray-300 p-0.5">
              {(["tag", "woche", "monat"] as const).map((v) => (
                <Link key={v} to={link({ ansicht: v })} className={cn("rounded-md px-3 py-1 text-sm font-medium", d.view === v ? "bg-gray-900 text-white" : "text-gray-600 hover:bg-gray-100")}>
                  {v === "tag" ? "Tag" : v === "woche" ? "Woche" : "Monat"}
                </Link>
              ))}
            </div>
          </div>
        </div>
        {d.view === "monat" ? (
          <MonthGrid days={d.days} items={d.items} month={d.date.slice(0, 7)} today={d.today} />
        ) : (
          <TimeGrid days={d.days} items={d.items} blocked={d.blocked} today={d.today} />
        )}
        <div className="flex flex-wrap gap-3 border-t border-gray-100 px-4 py-3 text-xs text-gray-600">
          {Object.entries(APPOINTMENT_STATUS).map(([k, v]) => (
            <span key={k} className="flex items-center gap-1.5">
              <span className={cn("size-2 rounded-full", toneDot[v.tone])} /> {v.label}
            </span>
          ))}
        </div>
      </Card>
      {d.items.some((a) => a.startMin < DAY_START * 60 || a.startMin >= DAY_END * 60) && d.view !== "monat" && (
        <p className="mt-2 text-xs text-gray-500">Hinweis: Termine außerhalb 06–20 Uhr werden am Rand angezeigt.</p>
      )}
    </>
  );
}
