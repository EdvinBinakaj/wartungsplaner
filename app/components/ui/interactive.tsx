import { X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useFetcher, useLocation, useSearchParams } from "react-router";

type Flash = { type: "success" | "error" | "info"; message: string };
import { Button, type ButtonVariant } from "./button";
import { cn } from "./cn";

// ---------- Dialog (natives <dialog>) ----------

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg";
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className={cn(
        "m-auto w-[calc(100%-2rem)] rounded-xl border border-gray-200 bg-white p-0 shadow-xl backdrop:bg-gray-900/40",
        size === "sm" ? "max-w-md" : size === "md" ? "max-w-lg" : "max-w-2xl",
      )}
    >
      {open && (
        <div>
          <div className="flex items-start justify-between gap-4 border-b border-gray-100 px-5 py-4">
            <div>
              <h2 className="text-base font-semibold text-gray-900">{title}</h2>
              {description && <p className="mt-1 text-sm text-gray-500">{description}</p>}
            </div>
            <button type="button" onClick={onClose} className="rounded-md p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600" aria-label="Schließen">
              <X className="size-5" />
            </button>
          </div>
          {children && <div className="px-5 py-4">{children}</div>}
          {footer && <div className="flex justify-end gap-2 border-t border-gray-100 bg-gray-50 px-5 py-3">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}

/** Button mit Sicherheitsabfrage, sendet eine Action per Fetcher. */
export function ConfirmAction({
  intent,
  fields = {},
  action,
  label,
  title,
  description,
  confirmLabel,
  variant = "danger",
  triggerVariant = "secondary",
  icon,
  size = "md",
  children,
}: {
  intent: string;
  fields?: Record<string, string>;
  action?: string;
  label: string;
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  variant?: ButtonVariant;
  triggerVariant?: ButtonVariant;
  icon?: ReactNode;
  size?: "sm" | "md";
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const fetcher = useFetcher();
  const busy = fetcher.state !== "idle";
  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data !== undefined) setOpen(false);
  }, [fetcher.state, fetcher.data]);
  return (
    <>
      <Button variant={triggerVariant} size={size} icon={icon} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        description={description}
        size="sm"
      >
        <fetcher.Form method="post" action={action} id={`confirm-${intent}`}>
          <input type="hidden" name="intent" value={intent} />
          {Object.entries(fields).map(([k, v]) => (
            <input key={k} type="hidden" name={k} value={v} />
          ))}
          {children}
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Abbrechen
            </Button>
            <Button type="submit" variant={variant} loading={busy}>
              {confirmLabel ?? label}
            </Button>
          </div>
        </fetcher.Form>
      </Dialog>
    </>
  );
}

/** Kleine Aktion ohne Rückfrage (Fetcher). */
export function ActionButton({
  intent,
  fields = {},
  action,
  children,
  variant = "secondary",
  size = "sm",
  icon,
}: {
  intent: string;
  fields?: Record<string, string>;
  action?: string;
  children: ReactNode;
  variant?: ButtonVariant;
  size?: "sm" | "md";
  icon?: ReactNode;
}) {
  const fetcher = useFetcher();
  return (
    <fetcher.Form method="post" action={action} className="inline">
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <Button type="submit" name="intent" value={intent} variant={variant} size={size} icon={icon} loading={fetcher.state !== "idle"}>
        {children}
      </Button>
    </fetcher.Form>
  );
}

// ---------- Tabs (als Links) ----------

export function Tabs({ tabs }: { tabs: Array<{ to: string; label: string; count?: number; end?: boolean }> }) {
  return (
    <nav className="-mx-1 mb-6 flex gap-1 overflow-x-auto border-b border-gray-200" aria-label="Bereiche">
      {tabs.map((t) => (
        <NavLink
          key={t.to}
          to={t.to}
          end={t.end ?? true}
          preventScrollReset
          className={({ isActive }) =>
            cn(
              "-mb-px flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-medium whitespace-nowrap",
              isActive ? "border-blue-600 text-blue-700" : "border-transparent text-gray-500 hover:border-gray-300 hover:text-gray-800",
            )
          }
        >
          {t.label}
          {t.count !== undefined && t.count > 0 && (
            <span className="rounded-full bg-gray-100 px-1.5 text-xs text-gray-600">{t.count}</span>
          )}
        </NavLink>
      ))}
    </nav>
  );
}

/** Segmentierte Filter-Auswahl über Suchparameter. */
export function FilterPills({
  param,
  options,
}: {
  param: string;
  options: Array<{ value: string; label: string }>;
}) {
  const [params] = useSearchParams();
  const { pathname } = useLocation();
  const current = params.get(param) ?? "";
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const next = new URLSearchParams(params);
        if (o.value) next.set(param, o.value);
        else next.delete(param);
        next.delete("page");
        return (
          <Link
            key={o.value}
            to={`${pathname}?${next}`}
            preventScrollReset
            className={cn(
              "rounded-full px-3 py-1 text-sm",
              current === o.value ? "bg-gray-900 text-white" : "bg-white text-gray-600 ring-1 ring-gray-200 hover:bg-gray-50",
            )}
          >
            {o.label}
          </Link>
        );
      })}
    </div>
  );
}

// ---------- Toast ----------

export function Toast({ flash }: { flash: Flash | null }) {
  const [visible, setVisible] = useState<Flash | null>(flash);
  useEffect(() => {
    setVisible(flash);
    if (!flash) return;
    const t = setTimeout(() => setVisible(null), 5000);
    return () => clearTimeout(t);
  }, [flash]);
  if (!visible) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4 sm:justify-end sm:pr-6">
      <div
        role="status"
        className={cn(
          "pointer-events-auto flex max-w-md items-start gap-3 rounded-lg px-4 py-3 text-sm text-white shadow-lg",
          visible.type === "error" ? "bg-red-600" : visible.type === "info" ? "bg-gray-900" : "bg-emerald-600",
        )}
      >
        <span className="flex-1">{visible.message}</span>
        <button type="button" onClick={() => setVisible(null)} aria-label="Schließen" className="opacity-80 hover:opacity-100">
          <X className="size-4" />
        </button>
      </div>
    </div>
  );
}
