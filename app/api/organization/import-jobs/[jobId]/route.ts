import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { verifiedActionUser } from "@/lib/auth/verified-action-user";
import { getContactImportJobStatus } from "@/lib/organization/contact-import-jobs";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ jobId: string }> },
) {
  try {
    const { jobId } = await params;
    const supabase = await createClient();
    const user = await verifiedActionUser();

    if (!user) {
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401 },
      );
    }

    const result = await getContactImportJobStatus({
      supabase,
      jobId,
      userId: user.id,
    });

    return NextResponse.json(result, {
      status: result.success ? 200 : 400,
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch {
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 },
    );
  }
}
