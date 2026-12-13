import { Mail, Phone, Search, UserPlus, Users } from "lucide-react";
import { Form, Link, useSearchParams } from "react-router";

import type { Route } from "./+types/list";
import { addressLabel } from "~/components/app/appointments";
import { ButtonLink } from "~/components/ui/button";
import { Badge, Card, EmptyState, PageHeader } from "~/components/ui/display";
import { inputClass } from "~/components/ui/form";
import { FilterPills } from "~/components/ui/interactive";
import { Pagination, SortTh, TBody, Td, THead, Table, Th } from "~/components/ui/table";
import { ctx } from "~/lib/auth.server";
import { pageParams, sanitizeSearch } from "~/lib/queries.server";
import { formatDateDE } from "../../../../supabase/functions/_shared/time.ts";

export const meta = () => [{ title: "Kunden · Wartungsmanager" }];

const SORTS: Record<string, string> = {
  name: "last_name",
  nummer: "customer_number",
  ort: "city",
  erstellt: "created_at",
};

export async function loader({ request, context }: Route.LoaderArgs) {
  const { supabase } = ctx(context);
  const url = new URL(request.url);
  const q = sanitizeSearch(url.searchParams.get("q") ?? "");
  const status = url.searchParams.get("status") ?? "aktiv";
  const sort = SORTS[url.searchParams.get("sort") ?? "name"] ?? "last_name";
  const asc = url.searchParams.get("dir") !== "desc";
  const { page, pageSize, from, to } = pageParams(url);

  let query = supabase
    .from("customers")
    .select(
      "id, customer_number, first_name, last_name, company_name, email, phone, mobile_phone, street, house_number, postal_code, city, is_active, created_at, heating_systems(count), maintenance_plans(next_due_date, is_active)",
      { count: "exact" },
    )
    .order(sort, { ascending: asc, nullsFirst: false })
    .order("first_name")
    .range(from, to);
  if (status === "aktiv") query = query.eq("is_active", true);
  if (status === "inaktiv") query = query.eq("is_active", false);
  if (q) {
    const like = `%${q}%`;
    query = query.or(
      ["first_name", "last_name", "company_name", "email", "phone", "mobile_phone", "city", "postal_code", "street", "customer_number"]
        .map((c) => `${c}.ilike.${like}`)
        .join(","),
    );
  }
  const { data, count, error } = await query;
  if (error) throw new Response(error.message, { status: 500 });
  return { customers: data ?? [], total: count ?? 0, page, pageSize, q };
}

export default function CustomerList({ loaderData }: Route.ComponentProps) {
  const { customers, total, page, pageSize, q } = loaderData;
  const [params] = useSearchParams();
  return (
    <>
      <PageHeader
        title="Kunden"
        description={`${total} ${total === 1 ? "Kunde" : "Kunden"}`}
        actions={
          <ButtonLink to="/kunden/neu" variant="primary" icon={<UserPlus className="size-4" />}>
            Neuer Kunde
          </ButtonLink>
        }
      />
      <Card padded={false}>
        <div className="flex flex-col gap-3 border-b border-gray-100 p-4 sm:flex-row sm:items-center sm:justify-between">
          <Form method="get" className="relative w-full sm:max-w-sm">
            {params.get("status") && <input type="hidden" name="status" value={params.get("status")!} />}
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-gray-400" />
            <input type="search" name="q" defaultValue={q} placeholder="Name, Ort, Telefon, Kundennr. …" className={`${inputClass} pl-9`} aria-label="Kunden suchen" />
          </Form>
          <FilterPills
            param="status"
            options={[
              { value: "", label: "Aktiv" },
              { value: "inaktiv", label: "Inaktiv" },
              { value: "alle", label: "Alle" },
            ]}
          />
        </div>
        {customers.length === 0 ? (
          <EmptyState
            icon={Users}
            title={q ? "Keine Kunden gefunden" : "Noch keine Kunden"}
            description={q ? `Keine Treffer für „${q}“.` : "Legen Sie Ihren ersten Kunden an."}
            action={!q && <ButtonLink to="/kunden/neu" variant="primary">Kunde anlegen</ButtonLink>}
          />
        ) : (
          <>
            {/* Mobil: Karten */}
            <ul className="divide-y divide-gray-100 md:hidden">
              {customers.map((c) => (
                <li key={c.id}>
                  <Link to={`/kunden/${c.id}`} className="block px-4 py-3 hover:bg-gray-50">
                    <p className="font-medium text-gray-900">
                      {c.last_name}, {c.first_name}
                      {!c.is_active && <span className="ml-2 text-xs text-gray-400">inaktiv</span>}
                    </p>
                    {c.company_name && <p className="text-sm text-gray-600">{c.company_name}</p>}
                    <p className="text-sm text-gray-500">{addressLabel(c) || "Keine Adresse"}</p>
                  </Link>
                </li>
              ))}
            </ul>
            {/* Desktop: Tabelle */}
            <div className="hidden md:block">
              <Table>
                <THead>
                  <SortTh field="nummer">Nr.</SortTh>
                  <SortTh field="name">Kunde</SortTh>
                  <Th>Kontakt</Th>
                  <SortTh field="ort">Adresse</SortTh>
                  <Th>Anlagen</Th>
                  <Th>Nächste Wartung</Th>
                </THead>
                <TBody>
                  {customers.map((c) => {
                    const due = (c.maintenance_plans as { next_due_date: string; is_active: boolean }[])
                      .filter((p) => p.is_active)
                      .map((p) => p.next_due_date)
                      .sort()[0];
                    const systems = (c.heating_systems as { count: number }[])[0]?.count ?? 0;
                    return (
                      <tr key={c.id} className="hover:bg-gray-50">
                        <Td className="text-gray-500 tabular-nums">{c.customer_number ?? "–"}</Td>
                        <Td>
                          <Link to={`/kunden/${c.id}`} className="font-medium text-gray-900 hover:text-blue-700">
                            {c.last_name}, {c.first_name}
                          </Link>
                          {c.company_name && <div className="text-xs text-gray-500">{c.company_name}</div>}
                          {!c.is_active && <Badge>inaktiv</Badge>}
                        </Td>
                        <Td>
                          <div className="space-y-0.5 text-xs text-gray-600">
                            {c.email && (
                              <div className="flex items-center gap-1.5">
                                <Mail className="size-3 text-gray-400" />
                                {c.email}
                              </div>
                            )}
                            {(c.mobile_phone || c.phone) && (
                              <div className="flex items-center gap-1.5">
                                <Phone className="size-3 text-gray-400" />
                                {c.mobile_phone || c.phone}
                              </div>
                            )}
                          </div>
                        </Td>
                        <Td className="text-gray-600">{addressLabel(c) || "–"}</Td>
                        <Td className="tabular-nums">{systems}</Td>
                        <Td className="tabular-nums">{due ? formatDateDE(due) : <span className="text-gray-400">–</span>}</Td>
                      </tr>
                    );
                  })}
                </TBody>
              </Table>
            </div>
            <Pagination page={page} pageSize={pageSize} total={total} />
          </>
        )}
      </Card>
    </>
  );
}
