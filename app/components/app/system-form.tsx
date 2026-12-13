import { Form, useNavigation } from "react-router";

import { Button, ButtonLink } from "~/components/ui/button";
import { Card } from "~/components/ui/display";
import { Checkbox, FormError, FormSection, SelectField, TextAreaField, TextField } from "~/components/ui/form";
import { HEATING_TYPES, INTERVAL_OPTIONS } from "~/lib/labels";

export function SystemForm({
  defaults = {},
  errors = {},
  customers,
  submitLabel,
  cancelTo,
  isNew,
  defaultInterval = 12,
}: {
  defaults?: Record<string, unknown>;
  errors?: Record<string, string>;
  customers: Array<{ value: string; label: string }>;
  submitLabel: string;
  cancelTo: string;
  isNew?: boolean;
  defaultInterval?: number;
}) {
  const busy = useNavigation().state === "submitting";
  const s = (k: string) => (defaults[k] == null ? undefined : String(defaults[k]));
  const b = (k: string, fb: boolean) => (defaults[k] == null ? fb : defaults[k] === true || defaults[k] === "on");
  return (
    <Form method="post" noValidate>
      <Card>
        <FormError errors={errors} />
        <div className="mt-2">
          <FormSection title="Zuordnung" description="Jede Anlage gehört zu genau einem Kunden.">
            <SelectField label="Kunde" name="customer_id" required options={customers} placeholder="Kunde auswählen …" defaultValue={s("customer_id")} error={errors.customer_id} className="sm:col-span-2" />
            <TextField label="Anlagenname" name="system_name" defaultValue={s("system_name")} error={errors.system_name} hint="z.B. „Gastherme Keller“" />
            <SelectField
              label="Heizungsart"
              name="heating_type"
              required
              defaultValue={s("heating_type") ?? "gas"}
              options={Object.entries(HEATING_TYPES).map(([value, label]) => ({ value, label }))}
              error={errors.heating_type}
            />
          </FormSection>
          <FormSection title="Technische Daten">
            <TextField label="Hersteller" name="manufacturer" defaultValue={s("manufacturer")} error={errors.manufacturer} />
            <TextField label="Modell" name="model" defaultValue={s("model")} error={errors.model} />
            <TextField label="Seriennummer" name="serial_number" defaultValue={s("serial_number")} error={errors.serial_number} />
            <TextField label="Leistung (kW)" name="rated_power_kw" inputMode="decimal" defaultValue={s("rated_power_kw")} error={errors.rated_power_kw} />
            <TextField label="Installationsdatum" name="installation_date" type="date" defaultValue={s("installation_date")} error={errors.installation_date} />
            <TextField label="Inbetriebnahme" name="commissioning_date" type="date" defaultValue={s("commissioning_date")} error={errors.commissioning_date} />
            <TextField label="Garantie bis" name="warranty_until" type="date" defaultValue={s("warranty_until")} error={errors.warranty_until} />
            <TextField label="Standort" name="location_description" defaultValue={s("location_description")} error={errors.location_description} hint="z.B. Keller, Heizraum links" />
            <TextAreaField label="Notizen" name="notes" defaultValue={s("notes")} error={errors.notes} className="sm:col-span-2" />
            <Checkbox name="is_active" label="Anlage aktiv" description="Inaktive Anlagen werden nicht automatisch eingeplant." defaultChecked={b("is_active", true)} className="sm:col-span-2" />
          </FormSection>
          {isNew && (
            <FormSection title="Wartungsplan" description="Legt fest, wann die nächste Wartung automatisch eingeplant wird.">
              <Checkbox name="create_plan" label="Wartungsplan anlegen" defaultChecked={b("create_plan", true)} className="sm:col-span-2" />
              <SelectField
                label="Wartungsintervall"
                name="plan_interval_months"
                defaultValue={s("plan_interval_months") ?? String(defaultInterval)}
                options={[...INTERVAL_OPTIONS, { value: 18, label: "Alle 18 Monate" }, { value: 36, label: "Alle 3 Jahre" }].map((o) => ({ value: String(o.value), label: o.label }))}
              />
              <TextField label="Letzte Wartung" name="plan_last_date" type="date" defaultValue={s("plan_last_date")} error={errors.plan_last_date} hint="Leer lassen, wenn unbekannt – dann ist die Wartung sofort fällig." />
            </FormSection>
          )}
        </div>
      </Card>
      <div className="mt-4 flex justify-end gap-2">
        <ButtonLink to={cancelTo} variant="ghost">
          Abbrechen
        </ButtonLink>
        <Button type="submit" loading={busy}>
          {submitLabel}
        </Button>
      </div>
    </Form>
  );
}
