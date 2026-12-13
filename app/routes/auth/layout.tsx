import { Flame } from "lucide-react";
import { Outlet, redirect } from "react-router";

import type { Route } from "./+types/layout";
import { getSupabase } from "~/lib/auth.server";

export async function loader({ context, request }: Route.LoaderArgs) {
  // Eingeloggte Nutzer brauchen Login/Registrierung nicht (Passwort-neu schon)
  if (new URL(request.url).pathname === "/passwort-neu") return null;
  const { data } = await getSupabase(context).auth.getClaims();
  if (data?.claims?.sub) throw redirect("/");
  return null;
}

export default function AuthLayout() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gray-50 px-4 py-12">
      <div className="mb-8 flex items-center gap-2.5">
        <span className="grid size-10 place-items-center rounded-xl bg-blue-600 text-white shadow-sm">
          <Flame className="size-5" />
        </span>
        <span className="text-lg font-semibold tracking-tight text-gray-900">Wartungsmanager</span>
      </div>
      <div className="w-full max-w-sm rounded-xl border border-gray-200 bg-white p-6 shadow-sm sm:p-8">
        <Outlet />
      </div>
      <p className="mt-8 text-xs text-gray-400">Heizungswartung digital verwalten</p>
    </div>
  );
}
