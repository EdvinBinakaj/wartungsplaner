// Gemeinsame Typen für Client und Server.

export type AppointmentListItem = {
  id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  status: string;
  is_automatic: boolean;
  customer_notified: boolean;
  technician_notified: boolean;
  calendar_sync_status: string | null;
  customer_response: string | null;
  maintenance_plan_id: string | null;
  customers: {
    id: string;
    first_name: string;
    last_name: string;
    company_name: string | null;
    street: string | null;
    house_number: string | null;
    postal_code: string | null;
    city: string | null;
  } | null;
  heating_systems: {
    id: string;
    system_name: string | null;
    heating_type: string;
    manufacturer: string | null;
    model: string | null;
  } | null;
};

export type FlashMessage = { type: "success" | "error" | "info"; message: string };
