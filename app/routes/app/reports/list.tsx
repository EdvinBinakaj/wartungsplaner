import { ClipboardList, FileDown, Search } from "lucide-react";
import { Form, Link } from "react-router";

import type { Route } from "./+types/list";
import { customerLabel, systemShort } from "~/components/app/appointments";
import { Badge, Card, EmptyState, PageHeader } from "~/components/ui/display";
import { inputClass } from "~/components/ui/form";
import { FilterPills } from "~/components/ui/interactive";
import { Pagination, TBody, Td, THead, Table, Th } from "~/components/ui/table";
import { ctx } from "~/lib/auth.server";
import { pageParams, sanitizeSearch } from "~/lib/queries.server";
import { formatDateDE } from "../../../../supabase/functions/_shared/time.ts";

export const meta = () => [{ title: "Wartungsprotokolle · Wartungsmanager" }];

export async function loader({ request, context }: Route.LoaderArgs) {
  const { supabase } = ctx(context);
  const url = new URL(request.url);
  const q = sanitizeSearch(url.searchParams.get("q") ?? "");
  const filter = url.searchParams.get("filter") ?? "";
  const { page, pageSize, from, to } = pageParams(url);
  let query = supabase
    .from("maintenance_reports")
    .select(
      "id, performed_at, technician_name, detected_defects, create_followup, next_maintenance_date, customers!inner(id, first_name, last_name, company_name, city), heating_systems(system_name, heating_type, manufacturer, model)",
      { count: "exact" },
    )
    .order("performed_at", { ascending: false })
    .range(from, to);
  if (filter === "maengel") query = query.not("detected_defects", "is", null);
  if (q) {
    const like = `%${q}%`;
    query = query.or(`first_name.ilike.${like},last_name.ilike.${like},company_name.ilike.${like},city.ilike.${like}`, { referencedTable: "customers" });
  }
  const { data, count, error } = await query;
  if (error) throw new Response(error.message, { status: 500 });
  return { reports: data ?? [], total: count ?? 0, page, pageSize, q };
}

export default function Reports({ loaderData: d }: Route.ComponentProps) {
  return (
    <>
      <PageHeader title="Wartungsprotokolle" description={`${d.total} Protokolle`} />
      <Card padded={false}>
        <div className="flex flex-col gap-3 border-b border-gray-100 p-4 sm:flex-row sm:items-center sm:justify-between">
          <Form method="get" className="relative w-full sm:max-w-sm">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-gray-400" />
            <input type="search" name="q" defaultValue={d.q} placeholder="Kunde oder Ort …" className={`${inputClass} pl-9`} aria-label="Protokolle suchen" />
          </Form>
          <FilterPills param="filter" options={[{ value: "", label: "Alle" }, { value: "maengel", label: "Mit Mängeln" }]} />
        </div>
        {d.reports.length === 0 ? (
          <EmptyState icon={ClipboardList} title="Noch keine Wartungsprotokolle" description="Protokolle entstehen beim Abschließen einer Wartung." />
        ) : (
          <>
            <Table>
              <THead>
                <Th>Datum</Th>
                <Th>Kunde / Anlage</Th>
                <Th className="hidden md:table-cell">Techniker</Th>
                <Th className="hidden sm:table-cell">Nächste Wartung</Th>
                <Th />
              </THead>
              <TBody>
                {d.reports.map((r) => (
                  <tr key={r.id} className="hover:bg-gray-50">
                    <Td className="tabular-nums">
                      <Link to={`/protokolle/${r.id}`} className="font-medium text-gray-900 hover:text-blue-700">
                        {formatDateDE(new Date(r.performed_at))}
                      </Link>
                    </Td>
                    <Td>
                      <span className="text-gray-900">{customerLabel(r.customers as never)}</span>
                      <div className="text-xs text-gray-500">{systemShort(r.heating_systems as never)}</div>
                      {r.detected_defects && <Badge tone="amber">Mängel</Badge>}
                    </Td>
                    <Td className="hidden text-gray-600 md:table-cell">{r.technician_name ?? "–"}</Td>
                    <Td className="hidden text-gray-600 sm:table-cell">
                      {r.create_followup ? (r.next_maintenance_date ? formatDateDE(r.next_maintenance_date) : "lt. Intervall") : "keine"}
                    </Td>
                    <Td className="text-right">
                      <a href={`/protokolle/${r.id}/pdf`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-blue-600 hover:underline">
                        <FileDown className="size-4" /> PDF
                      </a>
                    </Td>
                  </tr>
                ))}
              </TBody>
            </Table>
            <Pagination page={d.page} pageSize={d.pageSize} total={d.total} />
          </>
        )}
      </Card>
    </>
  );
}
