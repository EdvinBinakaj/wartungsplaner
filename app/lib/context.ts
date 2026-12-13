import type { SupabaseClient } from "@supabase/supabase-js";
import { createContext } from "react-router";

export type SessionUser = { id: string; email: string | null };

export const supabaseContext = createContext<SupabaseClient | null>(null);
export const userContext = createContext<SessionUser | null>(null);
