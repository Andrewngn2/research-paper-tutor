export type SupabaseConfig = {
  url: string;
  secretKey: string;
};

export class SupabaseNotConfiguredError extends Error {
  constructor() {
    super("Supabase is not configured. Set SUPABASE_URL and SUPABASE_SECRET_KEY.");
    this.name = "SupabaseNotConfiguredError";
  }
}

export function getSupabaseConfig(
  environment: {
    SUPABASE_URL?: string;
    SUPABASE_SECRET_KEY?: string;
  },
): SupabaseConfig {
  const url = environment.SUPABASE_URL?.trim();
  const secretKey = environment.SUPABASE_SECRET_KEY?.trim();

  if (!url || !secretKey) {
    throw new SupabaseNotConfiguredError();
  }

  return { url, secretKey };
}
