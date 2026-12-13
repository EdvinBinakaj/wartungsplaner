import type { ReactNode } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import { ChevronDown, ChevronUp } from "lucide-react";

import { cn } from "./cn";

export function Table({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">{children}</table>
    </div>
  );
}

export function THead({ children }: { children: ReactNode }) {
  return (
    <thead className="border-b border-gray-200 bg-gray-50/70 text-xs font-medium tracking-wide text-gray-500 uppercase">
      <tr>{children}</tr>
    </thead>
  );
}

export function Th({ children, className }: { children?: ReactNode; className?: string }) {
  return <th className={cn("px-4 py-2.5 font-medium whitespace-nowrap", className)}>{children}</th>;
}

/** Sortierbare Spaltenüberschrift über ?sort=feld&dir=asc|desc */
export function SortTh({ field, children, className }: { field: string; children: ReactNode; className?: string }) {
  const [params] = useSearchParams();
  const { pathname } = useLocation();
  const active = params.get("sort") === field;
  const dir = active && params.get("dir") === "asc" ? "desc" : "asc";
  const next = new URLSearchParams(params);
  next.set("sort", field);
  next.set("dir", dir);
  return (
    <th className={cn("px-4 py-2.5 font-medium whitespace-nowrap", className)}>
      <Link to={`${pathname}?${next}`} preventScrollReset className="inline-flex items-center gap-1 hover:text-gray-800">
        {children}
        {active && (params.get("dir") === "asc" ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />)}
      </Link>
    </th>
  );
}

export function TBody({ children }: { children: ReactNode }) {
  return <tbody className="divide-y divide-gray-100">{children}</tbody>;
}

export function Td({ children, className }: { children?: ReactNode; className?: string }) {
  return <td className={cn("px-4 py-3 align-middle", className)}>{children}</td>;
}

export function Pagination({ page, pageSize, total }: { page: number; pageSize: number; total: number }) {
  const [params] = useSearchParams();
  const { pathname } = useLocation();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  const link = (p: number) => {
    const next = new URLSearchParams(params);
    next.set("page", String(p));
    return `${pathname}?${next}`;
  };
  return (
    <div className="flex items-center justify-between border-t border-gray-100 px-4 py-3 text-sm text-gray-600">
      <span>
        Seite {page} von {pages} · {total} Einträge
      </span>
      <div className="flex gap-2">
        {page > 1 && (
          <Link to={link(page - 1)} className="rounded-md px-2 py-1 ring-1 ring-gray-200 hover:bg-gray-50">
            Zurück
          </Link>
        )}
        {page < pages && (
          <Link to={link(page + 1)} className="rounded-md px-2 py-1 ring-1 ring-gray-200 hover:bg-gray-50">
            Weiter
          </Link>
        )}
      </div>
    </div>
  );
}
