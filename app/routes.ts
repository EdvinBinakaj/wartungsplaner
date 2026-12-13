import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("kunden/neu", "routes/customer-new.tsx"),
  route("kunden/:id", "routes/customer-detail.tsx"),
  route("kunden/:id/bearbeiten", "routes/customer-edit.tsx"),
  route("kalender.ics", "routes/calendar.ts"),
] satisfies RouteConfig;
