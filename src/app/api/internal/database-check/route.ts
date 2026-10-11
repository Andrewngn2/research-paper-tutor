import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "../../../../lib/supabase-admin";
import { SupabaseNotConfiguredError } from "../../../../lib/supabase-config";
import { requireApiAuth } from "../../../../lib/required-auth";

export const runtime = "nodejs";

export async function GET() {
  if (process.env.NODE_ENV !== "development") {
    return new NextResponse(null, { status: 404 });
  }

  const authResponse = await requireApiAuth();
  if (authResponse) return authResponse;

  try {
    const { error } = await createSupabaseAdminClient().rpc("verify_database_access");

    if (error) {
      return NextResponse.json(
        { ok: false, error: "SUPABASE_CHECK_FAILED", message: "Database access check failed." },
        { status: 502 },
      );
    }

    return NextResponse.json({ ok: true, message: "Supabase database access is configured." });
  } catch (error: unknown) {
    if (error instanceof SupabaseNotConfiguredError) {
      return NextResponse.json(
        { ok: false, error: "SUPABASE_NOT_CONFIGURED", message: error.message },
        { status: 503 },
      );
    }

    return NextResponse.json(
      { ok: false, error: "SUPABASE_CHECK_FAILED", message: "Database access check failed." },
      { status: 502 },
    );
  }
}
