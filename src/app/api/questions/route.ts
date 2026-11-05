import { generationGet, generationPost } from "../../../lib/generation-cache-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 180;

export async function GET(request: Request) { return generationGet(request, "questions"); }
export async function POST(request: Request) { return generationPost(request, "questions"); }
