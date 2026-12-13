import { type RouteConfig, index, layout, prefix, route } from "@react-router/dev/routes";

export default [
  // Öffentlich
  layout("routes/auth/layout.tsx", [
    route("login", "routes/auth/login.tsx"),
    route("registrieren", "routes/auth/register.tsx"),
    route("passwort-vergessen", "routes/auth/forgot-password.tsx"),
    route("passwort-neu", "routes/auth/reset-password.tsx"),
  ]),
  route("auth/confirm", "routes/auth/confirm.ts"),
  route("logout", "routes/auth/logout.ts"),
  route("t/:token", "routes/public/appointment-response.tsx"),

  // Geschützt
  layout("routes/app/layout.tsx", [
    index("routes/app/dashboard.tsx"),
    route("kalender", "routes/app/calendar.tsx"),

    ...prefix("kunden", [
      index("routes/app/customers/list.tsx"),
      route("neu", "routes/app/customers/new.tsx"),
      route(":id", "routes/app/customers/detail.tsx"),
      route(":id/bearbeiten", "routes/app/customers/edit.tsx"),
    ]),

    ...prefix("anlagen", [
      index("routes/app/systems/list.tsx"),
      route("neu", "routes/app/systems/new.tsx"),
      route(":id", "routes/app/systems/detail.tsx"),
      route(":id/bearbeiten", "routes/app/systems/edit.tsx"),
    ]),

    ...prefix("planung", [
      index("routes/app/planning/overview.tsx"),
      route("plaene/:id", "routes/app/planning/plan-edit.tsx"),
    ]),

    ...prefix("termine", [
      route("neu", "routes/app/appointments/new.tsx"),
      route(":id", "routes/app/appointments/detail.tsx"),
      route(":id/abschliessen", "routes/app/appointments/complete.tsx"),
    ]),

    ...prefix("protokolle", [
      index("routes/app/reports/list.tsx"),
      route(":id", "routes/app/reports/detail.tsx"),
    ]),

    route("benachrichtigungen", "routes/app/notifications.tsx"),

    ...prefix("einstellungen", [
      layout("routes/app/settings/layout.tsx", [
        index("routes/app/settings/profile.tsx"),
        route("wartung", "routes/app/settings/maintenance.tsx"),
        route("benachrichtigungen", "routes/app/settings/notifications.tsx"),
        route("integrationen", "routes/app/settings/integrations.tsx"),
        route("arbeitszeiten", "routes/app/settings/working-hours.tsx"),
        route("datenschutz", "routes/app/settings/privacy.tsx"),
      ]),
    ]),
    route("einstellungen/google/callback", "routes/app/settings/google-callback.ts"),
  ]),

  // Ressourcen (geschützt über eigene Prüfung)
  route("dateien/:id", "routes/resources/file.ts"),
  route("protokolle/:id/pdf", "routes/resources/report-pdf.ts"),
  route("export", "routes/resources/export.ts"),
  route("api/automation", "routes/resources/automation.ts"),
] satisfies RouteConfig;
