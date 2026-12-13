import { Form, useNavigation } from "react-router";

import { formatDateTimeDE } from "../../../supabase/functions/_shared/time.ts";
import { Button, ButtonLink } from "~/components/ui/button";
import { Card } from "~/components/ui/display";
import { Checkbox, FormError, FormSection, SelectField, TextAreaField, TextField } from "~/components/ui/form";
import { CHANNELS } from "~/lib/labels";

export type CustomerFormDefaults = Partial<Record<string, string | boolean | null>>;

export function CustomerForm({
  defaults = {},
  errors = {},
  submitLabel,
  cancelTo,
  consentInfo,
}: {
  defaults?: CustomerFormDefaults;
  errors?: Record<string, string>;
  submitLabel: string;
  cancelTo: string;
  consentInfo?: { email_consent_at: string | null; sms_consent_at: string | null; whatsapp_consent_at: string | null };
}) {
  const busy = useNavigation().state === "submitting";
  const s = (k: string) => (defaults[k] == null ? undefined : String(defaults[k]));
  const b = (k: string, fallback = false) => (defaults[k] == null ? fallback : defaults[k] === true || defaults[k] === "on");
  const consentAt = (k: "email" | "sms" | "whatsapp") => {
    const at = consentInfo?.[`${k}_consent_at`];
    return at ? `Einwilligung erteilt am ${formatDateTimeDE(at)}` : "Zeitpunkt wird beim Speichern dokumentiert.";
  };

  return (
    <Form method="post" noValidate>
      <Card>
        <FormError errors={errors} />
        <div className="mt-2">
          <FormSection title="Kontaktdaten" description="Name und Erreichbarkeit des Kunden.">
            <TextField label="Vorname" name="first_name" required defaultValue={s("first_name")} error={errors.first_name} autoComplete="off" />
            <TextField label="Nachname" name="last_name" required defaultValue={s("last_name")} error={errors.last_name} autoComplete="off" />
            <TextField label="Firmenname" name="company_name" defaultValue={s("company_name")} error={errors.company_name} hint="Optional, bei Gewerbekunden" />
            <TextField label="Kundennummer" name="customer_number" defaultValue={s("customer_number")} error={errors.customer_number} hint="Leer lassen für automatische Vergabe" />
            <TextField label="E-Mail" name="email" type="email" defaultValue={s("email")} error={errors.email} />
            <TextField label="Telefon" name="phone" type="tel" defaultValue={s("phone")} error={errors.phone} />
            <TextField label="Mobiltelefon" name="mobile_phone" type="tel" defaultValue={s("mobile_phone")} error={errors.mobile_phone} hint="Für SMS und WhatsApp" />
          </FormSection>

          <FormSection title="Adresse" description="Einsatzort der Wartung.">
            <TextField label="Straße" name="street" defaultValue={s("street")} error={errors.street} className="sm:col-span-1" />
            <TextField label="Hausnummer" name="house_number" defaultValue={s("house_number")} error={errors.house_number} />
            <TextField label="Postleitzahl" name="postal_code" inputMode="numeric" defaultValue={s("postal_code")} error={errors.postal_code} />
            <TextField label="Stadt" name="city" defaultValue={s("city")} error={errors.city} />
            <TextField label="Land" name="country" defaultValue={s("country") ?? "Deutschland"} error={errors.country} />
          </FormSection>

          <FormSection
            title="Kommunikation"
            description="Nachrichten werden nur über Kanäle mit dokumentierter Einwilligung versendet (DSGVO)."
          >
            <SelectField
              label="Bevorzugte Kommunikationsart"
              name="preferred_contact_method"
              defaultValue={s("preferred_contact_method") ?? "email"}
              options={Object.entries(CHANNELS).map(([value, label]) => ({ value, label }))}
              className="sm:col-span-2"
            />
            <div className="space-y-3 sm:col-span-2">
              <Checkbox name="email_consent" label="Einwilligung E-Mail" description={consentAt("email")} defaultChecked={b("email_consent")} />
              <Checkbox name="sms_consent" label="Einwilligung SMS" description={consentAt("sms")} defaultChecked={b("sms_consent")} />
              <Checkbox name="whatsapp_consent" label="Einwilligung WhatsApp" description={consentAt("whatsapp")} defaultChecked={b("whatsapp_consent")} />
            </div>
          </FormSection>

          <FormSection title="Interne Notizen" description="Nur für Sie sichtbar.">
            <TextAreaField label="Notizen" name="notes" rows={4} defaultValue={s("notes")} error={errors.notes} className="sm:col-span-2" />
            <Checkbox name="is_active" label="Kunde aktiv" description="Inaktive Kunden werden nicht automatisch eingeplant." defaultChecked={b("is_active", true)} className="sm:col-span-2" />
          </FormSection>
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
