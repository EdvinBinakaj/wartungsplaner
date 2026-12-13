import type { ReactNode } from "react";
import { useFetcher } from "react-router";

import {
  formatDate,
  mailLink,
  relativeDays,
  reminderMessage,
  telLink,
  whatsAppLink,
  type DueStatus,
} from "~/lib/maintenance";

const badgeStyles: Record<DueStatus, string> = {
  overdue: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  due: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300",
  ok: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  none: "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300",
};

const badgeLabels: Record<DueStatus, string> = {
  overdue: "Überfällig",
  due: "Bald fällig",
  ok: "Im Plan",
  none: "Keine Wartung",
};

export function StatusBadge({ status }: { status: DueStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${badgeStyles[status]}`}
    >
      {badgeLabels[status]}
    </span>
  );
}

export function DueText({ daysLeft, nextDue }: { daysLeft: number | null; nextDue: string | null }) {
  return (
    <span>
      {nextDue && <span className="font-medium">{formatDate(nextDue)}</span>}
      {nextDue && " · "}
      <span className="text-gray-600 dark:text-gray-400">{relativeDays(daysLeft)}</span>
    </span>
  );
}

type ContactCustomer = {
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  nextDue: string | null;
};

export function ContactButtons({ customer }: { customer: ContactCustomer }) {
  const text = customer.nextDue
    ? reminderMessage(customer.name, customer.contactPerson, customer.nextDue)
    : "";
  const wa = customer.nextDue ? whatsAppLink(customer.phone, text) : null;
  const mail = customer.nextDue
    ? mailLink(customer.email, `Wartungstermin ${formatDate(customer.nextDue)}`, text)
    : null;
  const tel = telLink(customer.phone);

  if (!wa && !mail && !tel) {
    return <p className="text-sm text-gray-500">Keine Kontaktdaten hinterlegt.</p>;
  }

  return (
    <div className="flex flex-wrap gap-2">
      {wa && (
        <a href={wa} target="_blank" rel="noreferrer" className={buttonClass("whatsapp")}>
          WhatsApp
        </a>
      )}
      {mail && (
        <a href={mail} className={buttonClass("secondary")}>
          E-Mail
        </a>
      )}
      {tel && (
        <a href={tel} className={buttonClass("secondary")}>
          Anrufen
        </a>
      )}
    </div>
  );
}

export type ButtonVariant = "primary" | "secondary" | "danger" | "whatsapp" | "ghost";

export function buttonClass(variant: ButtonVariant = "primary", extra = ""): string {
  const base =
    "inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 cursor-pointer";
  const variants: Record<ButtonVariant, string> = {
    primary: "bg-blue-600 text-white hover:bg-blue-700",
    secondary:
      "border border-gray-300 bg-white text-gray-800 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100 dark:hover:bg-gray-800",
    danger: "bg-red-600 text-white hover:bg-red-700",
    whatsapp: "bg-[#25D366] text-white hover:bg-[#1ebe5a]",
    ghost: "text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800",
  };
  return `${base} ${variants[variant]} ${extra}`;
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`rounded-xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-800 dark:bg-gray-900 ${className}`}
    >
      {children}
    </div>
  );
}

export function Field({
  label,
  name,
  error,
  hint,
  children,
}: {
  label: string;
  name: string;
  error?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={name} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      {children}
      {hint && !error && <p className="mt-1 text-xs text-gray-500">{hint}</p>}
      {error && (
        <p id={`${name}-error`} className="mt-1 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}

export const inputClass =
  "block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-500/30 focus:outline-none dark:border-gray-700 dark:bg-gray-950";

/** Kleines Formular mit einem Button, das eine Aktion per `intent` auslöst. */
export function IntentButton({
  intent,
  label,
  variant = "secondary",
  fields = {},
  confirm,
  action,
}: {
  intent: string;
  label: string;
  variant?: ButtonVariant;
  fields?: Record<string, string>;
  confirm?: string;
  action?: string;
}) {
  const fetcher = useFetcher();
  return (
    <fetcher.Form
      method="post"
      action={action}
      onSubmit={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
    >
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <button
        type="submit"
        name="intent"
        value={intent}
        disabled={fetcher.state !== "idle"}
        className={buttonClass(variant)}
      >
        {label}
      </button>
    </fetcher.Form>
  );
}
