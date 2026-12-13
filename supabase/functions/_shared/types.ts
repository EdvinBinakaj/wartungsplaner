// Zeilentypen der bestehenden Supabase-Tabellen (nur die genutzten Spalten).

export type NotificationChannel = "email" | "sms" | "whatsapp";

export type AppointmentStatus =
  | "planned"
  | "confirmed"
  | "in_progress"
  | "completed"
  | "cancelled"
  | "rescheduled"
  | "overdue"
  | "customer_absent";

export type HeatingType =
  | "gas"
  | "oil"
  | "heat_pump"
  | "pellet"
  | "wood"
  | "electric"
  | "solar"
  | "hybrid"
  | "other";

export type Profile = {
  id: string;
  full_name: string | null;
  company_name: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  postal_code: string | null;
  city: string | null;
  country: string | null;
  timezone: string;
  logo_path: string | null;
  default_duration_minutes: number;
  default_interval_months: number;
  default_lead_days: number;
  auto_schedule_enabled: boolean;
  default_channel: NotificationChannel;
};

export type Customer = {
  id: string;
  user_id: string;
  customer_number: string | null;
  first_name: string;
  last_name: string;
  company_name: string | null;
  email: string | null;
  phone: string | null;
  mobile_phone: string | null;
  street: string | null;
  house_number: string | null;
  postal_code: string | null;
  city: string | null;
  country: string | null;
  preferred_contact_method: NotificationChannel | null;
  email_consent: boolean;
  sms_consent: boolean;
  whatsapp_consent: boolean;
  email_consent_at: string | null;
  sms_consent_at: string | null;
  whatsapp_consent_at: string | null;
  notes: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type HeatingSystem = {
  id: string;
  user_id: string;
  customer_id: string;
  system_name: string | null;
  heating_type: HeatingType;
  manufacturer: string | null;
  model: string | null;
  serial_number: string | null;
  installation_date: string | null;
  commissioning_date: string | null;
  location_description: string | null;
  rated_power_kw: number | null;
  warranty_until: string | null;
  notes: string | null;
  is_active: boolean;
  created_at: string;
};

export type MaintenancePlan = {
  id: string;
  user_id: string;
  customer_id: string;
  heating_system_id: string;
  plan_name: string;
  interval_months: number;
  last_maintenance_date: string | null;
  next_due_date: string;
  auto_schedule: boolean;
  scheduling_lead_days: number;
  handwerker_reminder_days: number;
  customer_reminder_days: number;
  is_active: boolean;
  notes: string | null;
  scheduling_status: "ok" | "needs_manual";
  scheduling_note: string | null;
  last_scheduling_attempt_at: string | null;
};

export type Appointment = {
  id: string;
  user_id: string;
  customer_id: string;
  heating_system_id: string;
  maintenance_plan_id: string | null;
  assigned_employee_id: string | null;
  title: string;
  description: string | null;
  internal_notes: string | null;
  starts_at: string;
  ends_at: string;
  status: AppointmentStatus;
  is_automatic: boolean;
  customer_notified: boolean;
  technician_notified: boolean;
  calendar_event_id: string | null;
  calendar_event_etag: string | null;
  calendar_sync_status: string | null;
  calendar_last_synced_at: string | null;
  calendar_last_error: string | null;
  completed_at: string | null;
  cancellation_reason: string | null;
  period_due_date: string | null;
  idempotency_key: string | null;
  confirmation_token_hash: string | null;
  customer_response: "confirmed" | "reschedule_requested" | "cancel_requested" | null;
  customer_response_note: string | null;
  customer_response_at: string | null;
  reminder_sent_at: string | null;
  created_at: string;
  updated_at: string;
};

export type NotificationPreferences = {
  user_id: string;
  technician_email_enabled: boolean;
  technician_sms_enabled: boolean;
  technician_whatsapp_enabled: boolean;
  customer_email_enabled: boolean;
  customer_sms_enabled: boolean;
  customer_whatsapp_enabled: boolean;
  notify_on_appointment_created: boolean;
  notify_before_appointment: boolean;
  notify_on_appointment_changed: boolean;
  notify_after_maintenance: boolean;
  notify_on_followup_created: boolean;
  technician_reminder_days: number;
  customer_reminder_days: number;
  templates: Record<string, { subject?: string; body?: string }>;
  send_report_to_customer: boolean;
};

export type WorkingHours = {
  id: string;
  weekday: number;
  start_time: string;
  end_time: string;
  is_available: boolean;
  employee_id: string | null;
};

export type BlockedTime = {
  id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  reason: string | null;
  employee_id: string | null;
};

export type Integration = {
  id: string;
  user_id: string;
  provider: "google_calendar" | "resend" | "twilio" | "whatsapp";
  is_connected: boolean;
  is_active: boolean;
  external_account_id: string | null;
  external_account_name: string | null;
  settings: Record<string, unknown>;
  last_sync_at: string | null;
  last_error: string | null;
};

export const DEFAULT_PREFERENCES: Omit<NotificationPreferences, "user_id"> = {
  technician_email_enabled: true,
  technician_sms_enabled: false,
  technician_whatsapp_enabled: false,
  customer_email_enabled: true,
  customer_sms_enabled: false,
  customer_whatsapp_enabled: false,
  notify_on_appointment_created: true,
  notify_before_appointment: true,
  notify_on_appointment_changed: true,
  notify_after_maintenance: true,
  notify_on_followup_created: true,
  technician_reminder_days: 7,
  customer_reminder_days: 7,
  templates: {},
  send_report_to_customer: true,
};
