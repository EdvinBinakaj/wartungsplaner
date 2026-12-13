// Einfache Datei-Datenbank (JSON). Für das Pilotprojekt völlig ausreichend;
// Pfad über DATA_FILE änderbar (z.B. auf ein Docker-Volume).
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { computeDue, todayISO, type DueStatus } from "./maintenance";

export type Customer = {
  id: string;
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: string;
  intervalMonths: number;
  notes: string;
  /** Fälligkeitsdatum, für das der Kunde bereits kontaktiert wurde. */
  contactedFor: string | null;
  contactedAt: string | null;
  createdAt: string;
};

export type Maintenance = {
  id: string;
  customerId: string;
  date: string;
  notes: string;
  createdAt: string;
};

export type CustomerView = Customer & {
  lastDate: string | null;
  nextDue: string | null;
  daysLeft: number | null;
  status: DueStatus;
  contacted: boolean;
};

type DB = { customers: Customer[]; maintenances: Maintenance[] };

const DATA_FILE = path.resolve(process.env.DATA_FILE ?? "data/db.json");

async function read(): Promise<DB> {
  try {
    const db = JSON.parse(await fs.readFile(DATA_FILE, "utf8")) as Partial<DB>;
    return { customers: db.customers ?? [], maintenances: db.maintenances ?? [] };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { customers: [], maintenances: [] };
    }
    throw error;
  }
}

async function write(db: DB): Promise<void> {
  await fs.mkdir(path.dirname(DATA_FILE), { recursive: true });
  const tmp = `${DATA_FILE}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(db, null, 2));
  await fs.rename(tmp, DATA_FILE);
}

// Schreibzugriffe nacheinander ausführen, damit sich nichts überschreibt.
let queue: Promise<unknown> = Promise.resolve();
function mutate<T>(fn: (db: DB) => T): Promise<T> {
  const run = queue.then(async () => {
    const db = await read();
    const result = fn(db);
    await write(db);
    return result;
  });
  queue = run.catch(() => {});
  return run;
}

function lastMaintenanceDate(db: DB, customerId: string): string | null {
  let last: string | null = null;
  for (const m of db.maintenances) {
    if (m.customerId === customerId && (!last || m.date > last)) last = m.date;
  }
  return last;
}

function toView(db: DB, customer: Customer, today: string): CustomerView {
  const lastDate = lastMaintenanceDate(db, customer.id);
  const due = computeDue(lastDate, customer.intervalMonths, today);
  return {
    ...customer,
    lastDate,
    ...due,
    contacted: due.nextDue !== null && customer.contactedFor === due.nextDue,
  };
}

function sortByDue(a: CustomerView, b: CustomerView): number {
  if (a.nextDue && b.nextDue) return a.nextDue.localeCompare(b.nextDue);
  if (a.nextDue) return -1;
  if (b.nextDue) return 1;
  return a.name.localeCompare(b.name, "de");
}

// ---------- Lesen ----------

export async function listCustomers(today = todayISO()): Promise<CustomerView[]> {
  const db = await read();
  return db.customers.map((c) => toView(db, c, today)).sort(sortByDue);
}

export async function getCustomer(
  id: string,
  today = todayISO(),
): Promise<{ customer: CustomerView; maintenances: Maintenance[] } | null> {
  const db = await read();
  const customer = db.customers.find((c) => c.id === id);
  if (!customer) return null;
  const maintenances = db.maintenances
    .filter((m) => m.customerId === id)
    .sort((a, b) => b.date.localeCompare(a.date));
  return { customer: toView(db, customer, today), maintenances };
}

// ---------- Schreiben ----------

export type CustomerInput = Pick<
  Customer,
  "name" | "contactPerson" | "phone" | "email" | "address" | "intervalMonths" | "notes"
>;

export function createCustomer(input: CustomerInput, lastDate: string | null) {
  return mutate((db) => {
    const now = new Date().toISOString();
    const customer: Customer = {
      ...input,
      id: crypto.randomUUID(),
      contactedFor: null,
      contactedAt: null,
      createdAt: now,
    };
    db.customers.push(customer);
    if (lastDate) {
      db.maintenances.push({
        id: crypto.randomUUID(),
        customerId: customer.id,
        date: lastDate,
        notes: "",
        createdAt: now,
      });
    }
    return customer;
  });
}

export function updateCustomer(id: string, input: CustomerInput) {
  return mutate((db) => {
    const customer = db.customers.find((c) => c.id === id);
    if (customer) Object.assign(customer, input);
    return customer ?? null;
  });
}

export function deleteCustomer(id: string) {
  return mutate((db) => {
    db.customers = db.customers.filter((c) => c.id !== id);
    db.maintenances = db.maintenances.filter((m) => m.customerId !== id);
  });
}

export function addMaintenance(customerId: string, date: string, notes: string) {
  return mutate((db) => {
    if (!db.customers.some((c) => c.id === customerId)) return null;
    const entry: Maintenance = {
      id: crypto.randomUUID(),
      customerId,
      date,
      notes,
      createdAt: new Date().toISOString(),
    };
    db.maintenances.push(entry);
    return entry;
  });
}

export function deleteMaintenance(customerId: string, maintenanceId: string) {
  return mutate((db) => {
    db.maintenances = db.maintenances.filter(
      (m) => !(m.id === maintenanceId && m.customerId === customerId),
    );
  });
}

/** Markiert, dass der Kunde für den aktuellen Fälligkeitstermin informiert wurde. */
export function setContacted(customerId: string, contacted: boolean) {
  return mutate((db) => {
    const customer = db.customers.find((c) => c.id === customerId);
    if (!customer) return;
    if (contacted) {
      const due = computeDue(
        lastMaintenanceDate(db, customerId),
        customer.intervalMonths,
        todayISO(),
      );
      customer.contactedFor = due.nextDue;
      customer.contactedAt = new Date().toISOString();
    } else {
      customer.contactedFor = null;
      customer.contactedAt = null;
    }
  });
}
