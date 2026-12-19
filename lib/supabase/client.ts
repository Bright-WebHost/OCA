import { createClient as createSupabaseClient } from "@supabase/supabase-js";

export function createClient(_branch?: string | null) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
  if (!url || !key) {
    throw new Error("Supabase browser client is not configured.");
  }
  return createSupabaseClient(url, key);
}
