import { savedGuidesGet } from "../../../../lib/generation-cache-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) { return savedGuidesGet(request); }
