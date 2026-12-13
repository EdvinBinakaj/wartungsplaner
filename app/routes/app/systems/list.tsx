import { Flame, Plus, Search } from "lucide-react";
import { Form, Link } from "react-router";

import type { Route } from "./+types/list";
import { customerLabel } from "~/components/app/appointments";
import { ButtonLink } from "~/components/ui/button";
import { Badge, Card, EmptyState, PageHeader } from "~/components/ui/display";
import { inputClass } from "~/components/ui/form";
import { FilterPills } from "~/components/ui/interactive";
import { Pagination, SortTh, TBody, Td, THead, Table, Th } from "~/components/ui/table";
import { ctx } from "~/lib/auth.server";
import { HEATING_TYPES, intervalLabel, type HeatingType } from "~/lib/labels";
import { pageParams, sanitizeSearch } from "~/lib/queries.server";
import { formatDateDE, todayInTz } from "../../../../supabase/functions/_shared/time.ts";

export const meta = () => [{ title: "Heizungsanlagen · Wartungsmanager" }];

const SORTS: Record<string, string> = { name: "system_name", hersteller: "manufacturer", erstellt: "created_at", garantie: "warranty_until" };

export async function loader({ request, context }: Route.LoaderArgs) {
  const { supabase } = ctx(context);
  const url = new URL(request.url);
  const q = sanitizeSearch(url.searchParams.get("q") ?? "");
  const type = url.searchParams.get("art") ?? "";
  const sort = SORTS[url.searchParams.get("sort") ?? "erstellt"] ?? "created_at";
  const asc = url.searchParams.get("dir") === "asc";
  const { page, pageSize, from, to } = pageParams(url);

  let query = supabase
    .from("heating_systems")
    .select(
      "id, system_name, heating_type, manufacturer, model, serial_number, rated_power_kw, warranty_until, is_active, customers!inner(id, first_name, last_name, company_name, city), maintenance_plans(next_due_date, interval_months, is_active)",
      { count: "exact" },
    )
    .order(sort, { ascending: asc, nullsFirst: false })
    .range(from, to);
  if (type) query = query.eq("heating_type", type);
  if (q) {
    const like = `%${q}%`;
    query = query.or(["system_name", "manufacturer", "model", "serial_number", "location_description"].map((c) => `${c}.ilike.${like}`).join(","));
  }
  const { data, count, error } = await query;
  if (error) throw new Response(error.message, { status: 500 });
  return { systems: data ?? [], total: count ?? 0, page, pageSize, q, today: todayInTz() };
}

export default function SystemList({ loaderData: d }: Route.ComponentProps) {
  return (
    <>
      <PageHeader
        title="Heizungsanlagen"
        description={`${d.total} Anlagen`}
        actions={<ButtonLink to="/anlagen/neu" variant="primary" icon={<Plus className="size-4" />}>Neue Anlage</ButtonLink>}
      />
      <Card padded={false}>
        <div className="flex flex-col gap-3 border-b border-gray-100 p-4">
          <Form method="get" className="relative w-full sm:max-w-sm">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-gray-400" />
            <input type="search" name="q" defaultValue={d.q} placeholder="Name, Hersteller, Seriennr. …" className={`${inputClass} pl-9`} aria-label="Anlagen suchen" />
          </Form>
          <FilterPills param="art" options={[{ value: "", label: "Alle" }, ...Object.entries(HEATING_TYPES).map(([value, label]) => ({ value, label }))]} />
        </div>
        {d.systems.length === 0 ? (
          <EmptyState icon={Flame} title="Keine Heizungsanlagen" description="Anlagen werden einem Kunden zugeordnet." action={<ButtonLink to="/anlagen/neu" variant="primary">Anlage anlegen</ButtonLink>} />
        ) : (
          <>
            <Table>
              <THead>
                <SortTh field="name">Anlage</SortTh>
                <Th className="hidden md:table-cell">Kunde</Th>
                <SortTh field="hersteller" className="hidden lg:table-cell">Hersteller / Modell</SortTh>
                <Th className="hidden sm:table-cell">Intervall</Th>
                <Th>Nächste Wartung</Th>
                <SortTh field="garantie" className="hidden lg:table-cell">Garantie</SortTh>
              </THead>
              <TBody>
                {d.systems.map((s) => {
                  const plan = (s.maintenance_plans as { next_due_date: string; interval_months: number; is_active: boolean }[]).find((p) => p.is_active);
                  const customer = s.customers as unknown as { id: string; first_name: string; last_name: string; company_name: string | null; city: string | null };
                  return (
                    <tr key={s.id} className="hover:bg-gray-50">
                      <Td>
                        <Link to={`/anlagen/${s.id}`} className="font-medium text-gray-900 hover:text-blue-700">
                          {s.system_name || HEATING_TYPES[s.heating_type as HeatingType]}
                        </Link>
                        <div className="text-xs text-gray-500">
                          {HEATING_TYPES[s.heating_type as HeatingType]}
                          {s.rated_power_kw ? ` · ${s.rated_power_kw} kW` : ""}
                          {!s.is_active && " · inaktiv"}
                        </div>
                        <div className="text-xs text-gray-500 md:hidden">{customerLabel(customer)}</div>
                      </Td>
                      <Td className="hidden md:table-cell">
                        <Link to={`/kunden/${customer.id}`} className="text-gray-700 hover:text-blue-700">
                          {customerLabel(customer)}
                        </Link>
                        {customer.city && <div className="text-xs text-gray-500">{customer.city}</div>}
                      </Td>
                      <Td className="hidden text-gray-600 lg:table-cell">{[s.manufacturer, s.model].filter(Boolean).join(" ") || "–"}</Td>
                      <Td className="hidden text-gray-600 sm:table-cell">{plan ? intervalLabel(plan.interval_months) : "–"}</Td>
                      <Td>
                        {plan ? (
                          <span className={plan.next_due_date < d.today ? "font-medium text-red-600" : "text-gray-900"}>{formatDateDE(plan.next_due_date)}</span>
                        ) : (
                          <Badge tone="amber">Kein Plan</Badge>
                        )}
                      </Td>
                      <Td className="hidden lg:table-cell">
                        {s.warranty_until ? (
                          <span className={s.warranty_until < d.today ? "text-gray-400" : "text-gray-700"}>{formatDateDE(s.warranty_until)}</span>
                        ) : (
                          "–"
                        )}
                      </Td>
                    </tr>
                  );
                })}
              </TBody>
            </Table>
            <Pagination page={d.page} pageSize={d.pageSize} total={d.total} />
          </>
        )}
      </Card>
    </>
  );
}
