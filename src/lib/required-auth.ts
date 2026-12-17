import "server-only";

import type { NextResponse } from "next/server";
import { LOCAL_USER_ID } from "./local-user";

/**
 * Who a request acts as (T0140). A local install has one person and no sign-in, so every request is the local user
 * the schema seeds (`public.app_users`). The return types keep the shape route handlers already check
 * (`"response" in auth`), so an install that adds accounts later only has to change this file.
 */
export type AuthStatus = "authenticated";

export async function getAuthStatus(): Promise<AuthStatus> {
  return "authenticated";
}

/** The user for an API route. */
export async function requireApiUser(): Promise<{ userId: string } | { response: NextResponse }> {
  return { userId: LOCAL_USER_ID };
}

/** The user for a DELETE route. */
export async function requireVerifiedApiUser(): Promise<{ userId: string } | { response: NextResponse }> {
  return { userId: LOCAL_USER_ID };
}

export async function requireApiAuth(): Promise<NextResponse | null> {
  return null;
}
