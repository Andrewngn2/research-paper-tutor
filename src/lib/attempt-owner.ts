import "server-only";

import { cookies } from "next/headers";
import { legacyOwnerIdFromCapability } from "./legacy-attempt-owner";

const COOKIE_NAME = "attempt_owner";

/** A legacy capability identifies unclaimed browser-profile rows only. */
export async function getLegacyAttemptOwnerId(): Promise<string | null> {
  const cookieStore = await cookies();
  return legacyOwnerIdFromCapability(cookieStore.get(COOKIE_NAME)?.value);
}
