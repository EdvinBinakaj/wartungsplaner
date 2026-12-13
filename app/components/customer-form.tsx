import { Form, Link, useNavigation } from "react-router";

import type { CustomerFormValues, FormErrors } from "~/lib/forms";
import { todayISO } from "~/lib/maintenance";
import { buttonClass, Field, inputClass } from "./ui";

export function CustomerForm({
  defaults,
  errors = {},
  showLastDate,
  submitLabel,
  cancelTo,
}: {
  defaults?: Partial<CustomerFormValues>;
  errors?: FormErrors;
  showLastDate: boolean;
  submitLabel: string;
  cancelTo: string;
}) {
  const navigation = useNavigation();
  const busy = navigation.state === "submitting";
  const d = defaults ?? {};

  return (
    <Form method="post" className="space-y-5" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Kunde / Firma *" name="name" error={errors.name}>
          <input
            id="name"
            name="name"
            required
            autoFocus
            defaultValue={d.name}
            className={inputClass}
            aria-invalid={!!errors.name}
          />
        </Field>
        <Field label="Ansprechpartner" name="contactPerson">
          <input id="contactPerson" name="contactPerson" defaultValue={d.contactPerson} className={inputClass} />
        </Field>
        <Field label="Telefon / WhatsApp" name="phone" hint="z.B. 0170 1234567">
          <input id="phone" name="phone" type="tel" defaultValue={d.phone} className={inputClass} />
        </Field>
        <Field label="E-Mail" name="email" error={errors.email}>
          <input
            id="email"
            name="email"
            type="email"
            defaultValue={d.email}
            className={inputClass}
            aria-invalid={!!errors.email}
          />
        </Field>
      </div>

      <Field label="Adresse" name="address">
        <input id="address" name="address" defaultValue={d.address} className={inputClass} />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        {showLastDate && (
          <Field
            label="Letzte Wartung"
            name="lastDate"
            error={errors.lastDate}
            hint="Daraus wird der nächste Termin berechnet."
          >
            <input
              id="lastDate"
              name="lastDate"
              type="date"
              max={todayISO()}
              defaultValue={d.lastDate}
              className={inputClass}
              aria-invalid={!!errors.lastDate}
            />
          </Field>
        )}
        <Field
          label="Wartungsintervall"
          name="intervalMonths"
          error={errors.intervalMonths}
        >
          <select
            id="intervalMonths"
            name="intervalMonths"
            defaultValue={d.intervalMonths ?? "12"}
            className={inputClass}
          >
            <option value="3">alle 3 Monate</option>
            <option value="6">alle 6 Monate</option>
            <option value="12">jährlich (12 Monate)</option>
            <option value="18">alle 18 Monate</option>
            <option value="24">alle 2 Jahre</option>
            <option value="36">alle 3 Jahre</option>
            {d.intervalMonths &&
              !["3", "6", "12", "18", "24", "36"].includes(d.intervalMonths) && (
                <option value={d.intervalMonths}>alle {d.intervalMonths} Monate</option>
              )}
          </select>
        </Field>
      </div>

      <Field label="Notizen" name="notes" hint="z.B. Anlagentyp, Zugang, Besonderheiten">
        <textarea id="notes" name="notes" rows={3} defaultValue={d.notes} className={inputClass} />
      </Field>

      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={buttonClass("primary")}>
          {busy ? "Speichern …" : submitLabel}
        </button>
        <Link to={cancelTo} className={buttonClass("ghost")}>
          Abbrechen
        </Link>
      </div>
    </Form>
  );
}
