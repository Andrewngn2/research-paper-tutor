import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";

const COOKIE_NAME = "attempt_owner";

/** Anonymous, browser-scoped capability. Possession of the HttpOnly cookie is the record boundary. */
export async function getAttemptOwnerId(): Promise<string> {
  const cookieStore = await cookies();
  let capability = cookieStore.get(COOKIE_NAME)?.value;
  if (!capability || !/^[a-f0-9]{64}$/.test(capability)) {
    capability = randomBytes(32).toString("hex");
    cookieStore.set(COOKIE_NAME, capability, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/",
      maxAge: 60 * 60 * 24 * 365 * 5,
    });
  }
  return createHash("sha256").update(capability).digest("hex");
}
