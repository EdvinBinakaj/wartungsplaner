import { redirect } from "react-router";

import type { Route } from "./+types/logout";
import { getSupabase } from "~/lib/auth.server";

export async function action({ context }: Route.ActionArgs) {
  await getSupabase(context).auth.signOut();
  return redirect("/login");
}

export async function loader() {
  return redirect("/");
}
