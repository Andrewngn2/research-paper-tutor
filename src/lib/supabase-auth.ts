import { createBrowserClient } from "@supabase/ssr";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

export function authConfig(): { url: string; publishableKey: string } | null {
  const candidateUrl = url?.trim();
  const candidateKey = publishableKey?.trim();
  if (!candidateUrl || !candidateKey) return null;
  try {
    const parsed = new URL(candidateUrl);
    const localHttp = parsed.protocol === "http:" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
    if (parsed.protocol !== "https:" && !localHttp) return null;
    return { url: candidateUrl, publishableKey: candidateKey };
  } catch {
    return null;
  }
}

export function isAuthConfigured(): boolean {
  return authConfig() !== null;
}

export function createAuthBrowserClient() {
  const config = authConfig();
  if (!config) return null;
  try {
    return createBrowserClient(config.url, config.publishableKey);
  } catch {
    return null;
  }
}
