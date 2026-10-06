import "server-only";

import { createClient } from "@supabase/supabase-js";
import { getSupabaseConfig } from "./supabase-config";

export function createSupabaseAdminClient() {
  const { url, secretKey } = getSupabaseConfig({
    SUPABASE_URL: process.env["SUPABASE_URL"],
    SUPABASE_SECRET_KEY: process.env["SUPABASE_SECRET_KEY"],
  });

  return createClient(url, secretKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}
