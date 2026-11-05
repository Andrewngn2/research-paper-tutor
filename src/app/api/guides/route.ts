import { generationGet, generationPost } from "../../../lib/generation-cache-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(request: Request) { return generationGet(request, "guide"); }
export async function POST(request: Request) { return generationPost(request, "guide"); }
