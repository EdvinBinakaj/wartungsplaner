import { isISODate, todayISO } from "./maintenance";

export type CustomerFormValues = {
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: string;
  intervalMonths: string;
  notes: string;
  lastDate: string;
};

export type FormErrors = Partial<Record<keyof CustomerFormValues, string>>;

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();

export function parseCustomerForm(fd: FormData, { requireLastDate = false } = {}) {
  const values: CustomerFormValues = {
    name: str(fd, "name"),
    contactPerson: str(fd, "contactPerson"),
    phone: str(fd, "phone"),
    email: str(fd, "email"),
    address: str(fd, "address"),
    intervalMonths: str(fd, "intervalMonths") || "12",
    notes: str(fd, "notes"),
    lastDate: str(fd, "lastDate"),
  };

  const errors: FormErrors = {};
  if (!values.name) errors.name = "Bitte einen Kundennamen angeben.";

  const interval = Number(values.intervalMonths);
  if (!Number.isInteger(interval) || interval < 1 || interval > 120) {
    errors.intervalMonths = "Intervall muss zwischen 1 und 120 Monaten liegen.";
  }

  if (values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) {
    errors.email = "Bitte eine gültige E-Mail-Adresse angeben.";
  }

  if (values.lastDate) {
    if (!isISODate(values.lastDate)) errors.lastDate = "Ungültiges Datum.";
    else if (values.lastDate > todayISO()) errors.lastDate = "Datum liegt in der Zukunft.";
  } else if (requireLastDate) {
    errors.lastDate = "Bitte das Datum der letzten Wartung angeben.";
  }

  const input = {
    name: values.name,
    contactPerson: values.contactPerson,
    phone: values.phone,
    email: values.email,
    address: values.address,
    intervalMonths: interval,
    notes: values.notes,
  };

  return { values, errors, input, hasErrors: Object.keys(errors).length > 0 };
}
