import { createHash } from "node:crypto";

/** Only the exact legacy cookie format can identify old, unclaimed rows. */
export function legacyOwnerIdFromCapability(capability: string | undefined): string | null {
  if (!capability || !/^[a-f0-9]{64}$/.test(capability)) return null;
  return createHash("sha256").update(capability).digest("hex");
}
