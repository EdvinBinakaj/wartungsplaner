import {
  Bell,
  CalendarDays,
  ClipboardList,
  FileText,
  Flame,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  Search,
  Settings,
  User,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Form, Link, NavLink, Outlet, useLocation, useNavigation } from "react-router";

import type { Route } from "./+types/layout";
import { buttonClass } from "~/components/ui/button";
import { cn } from "~/components/ui/cn";
import { ctx, requireAuthMiddleware } from "~/lib/auth.server";

export const middleware: Route.MiddlewareFunction[] = [requireAuthMiddleware];

export async function loader({ context }: Route.LoaderArgs) {
  const { supabase, user } = ctx(context);
  const [profile, events, plans, tasks, responses] = await Promise.all([
    supabase.from("profiles").select("full_name, company_name, email").eq("id", user.id).single(),
    supabase.from("system_events").select("id", { count: "exact", head: true }).is("resolved_at", null).eq("severity", "error"),
    supabase.from("maintenance_plans").select("id", { count: "exact", head: true }).eq("scheduling_status", "needs_manual").eq("is_active", true),
    supabase.from("manual_tasks").select("id", { count: "exact", head: true }).eq("status", "open"),
    supabase
      .from("appointments")
      .select("id", { count: "exact", head: true })
      .in("customer_response", ["reschedule_requested", "cancel_requested"])
      .in("status", ["planned", "confirmed", "rescheduled"]),
  ]);
  // Benachrichtigungseinstellungen beim ersten Besuch anlegen
  await supabase.from("notification_preferences").upsert({ user_id: user.id }, { onConflict: "user_id", ignoreDuplicates: true });

  return {
    user: {
      email: user.email,
      name: profile.data?.full_name || profile.data?.email || user.email || "",
      company: profile.data?.company_name ?? "",
    },
    badges: {
      notifications: (events.count ?? 0) + (tasks.count ?? 0),
      planning: (plans.count ?? 0) + (responses.count ?? 0),
    },
  };
}

type NavItem = { to: string; label: string; icon: LucideIcon; badge?: number; end?: boolean };

export default function AppLayout({ loaderData }: Route.ComponentProps) {
  const { user, badges } = loaderData;
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const navigation = useNavigation();
  useEffect(() => setOpen(false), [location.pathname]);

  const nav: NavItem[] = [
    { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
    { to: "/kalender", label: "Wartungskalender", icon: CalendarDays },
    { to: "/kunden", label: "Kunden", icon: Users },
    { to: "/anlagen", label: "Heizungsanlagen", icon: Flame },
    { to: "/planung", label: "Wartungsplanung", icon: ClipboardList, badge: badges.planning },
    { to: "/protokolle", label: "Wartungsprotokolle", icon: FileText },
    { to: "/benachrichtigungen", label: "Benachrichtigungen", icon: Bell, badge: badges.notifications },
    { to: "/einstellungen", label: "Einstellungen", icon: Settings },
  ];

  const sidebar = (
    <div className="flex h-full flex-col">
      <Link to="/" className="flex h-16 shrink-0 items-center gap-2.5 px-5">
        <span className="grid size-8 place-items-center rounded-lg bg-blue-600 text-white">
          <Flame className="size-4" />
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-gray-900">Wartungsmanager</span>
          {user.company && <span className="block truncate text-xs text-gray-500">{user.company}</span>}
        </span>
      </Link>
      <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-2" aria-label="Hauptnavigation">
        {nav.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              cn(
                "group flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium",
                isActive ? "bg-blue-50 text-blue-700" : "text-gray-600 hover:bg-gray-100 hover:text-gray-900",
              )
            }
          >
            {({ isActive }) => (
              <>
                <item.icon className={cn("size-4.5 shrink-0", isActive ? "text-blue-600" : "text-gray-400 group-hover:text-gray-500")} />
                <span className="flex-1">{item.label}</span>
                {!!item.badge && (
                  <span className="rounded-full bg-red-100 px-1.5 py-0.5 text-xs font-semibold text-red-700 tabular-nums">
                    {item.badge}
                  </span>
                )}
              </>
            )}
          </NavLink>
        ))}
      </nav>
      <div className="border-t border-gray-200 p-3">
        <Link to="/einstellungen" className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-gray-100">
          <span className="grid size-8 place-items-center rounded-full bg-gray-200 text-xs font-semibold text-gray-700">
            {initials(user.name)}
          </span>
          <span className="min-w-0 text-sm">
            <span className="block truncate font-medium text-gray-900">{user.name}</span>
            <span className="block truncate text-xs text-gray-500">{user.email}</span>
          </span>
        </Link>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen">
      {/* Desktop-Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-gray-200 bg-white lg:block">{sidebar}</aside>

      {/* Mobile-Navigation */}
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button type="button" aria-label="Menü schließen" className="absolute inset-0 bg-gray-900/40" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85%] bg-white shadow-xl">
            <button type="button" onClick={() => setOpen(false)} className="absolute top-4 right-3 rounded-md p-1.5 text-gray-500 hover:bg-gray-100" aria-label="Menü schließen">
              <X className="size-5" />
            </button>
            {sidebar}
          </aside>
        </div>
      )}

      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-gray-200 bg-white/90 px-4 backdrop-blur sm:px-6">
          <button type="button" className="-ml-1 rounded-md p-2 text-gray-600 hover:bg-gray-100 lg:hidden" onClick={() => setOpen(true)} aria-label="Menü öffnen">
            <Menu className="size-5" />
          </button>
          <Form action="/kunden" method="get" role="search" className="relative max-w-md flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-gray-400" />
            <input
              type="search"
              name="q"
              placeholder="Kunden suchen …"
              aria-label="Kunden suchen"
              className="h-9 w-full rounded-lg border border-gray-200 bg-gray-50 pr-3 pl-9 text-sm placeholder:text-gray-400 focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:outline-none"
            />
          </Form>
          <div className="ml-auto flex items-center gap-2">
            <Link to="/termine/neu" className={buttonClass("primary", "sm", "hidden sm:inline-flex")}>
              <Plus className="size-4" /> Neue Wartung
            </Link>
            <Link to="/termine/neu" className={buttonClass("primary", "sm", "px-2 sm:hidden")} aria-label="Neue Wartung">
              <Plus className="size-4" />
            </Link>
            <Link to="/benachrichtigungen" className="relative rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-700" aria-label="Benachrichtigungen">
              <Bell className="size-5" />
              {badges.notifications > 0 && <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-red-500" />}
            </Link>
            <details className="relative">
              <summary className="grid size-9 cursor-pointer list-none place-items-center rounded-full bg-gray-100 text-xs font-semibold text-gray-700 hover:bg-gray-200 [&::-webkit-details-marker]:hidden" aria-label="Benutzermenü">
                {initials(user.name)}
              </summary>
              <div className="absolute right-0 mt-2 w-56 rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                <div className="border-b border-gray-100 px-3 py-2 text-sm">
                  <p className="truncate font-medium">{user.name}</p>
                  <p className="truncate text-xs text-gray-500">{user.email}</p>
                </div>
                <Link to="/einstellungen" className="flex items-center gap-2 px-3 py-2 text-sm text-gray-700 hover:bg-gray-50">
                  <User className="size-4 text-gray-400" /> Profil
                </Link>
                <Link to="/einstellungen/wartung" className="flex items-center gap-2 px-3 py-2 text-sm text-gray-700 hover:bg-gray-50">
                  <Settings className="size-4 text-gray-400" /> Einstellungen
                </Link>
                <Form method="post" action="/logout">
                  <button type="submit" className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50">
                    <LogOut className="size-4 text-gray-400" /> Abmelden
                  </button>
                </Form>
              </div>
            </details>
          </div>
        </header>
        {navigation.state === "loading" && (
          <div className="fixed top-0 right-0 left-0 z-50 h-0.5 animate-pulse bg-blue-600 lg:left-64" aria-hidden />
        )}
        <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:py-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

function initials(name: string) {
  return (
    name
      .split(/[\s@.]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join("") || "?"
  );
}
