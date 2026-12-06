import { NextResponse } from "next/server";
import { getOrganizationEnrollmentMode } from "@/lib/organization/enrollment-admission";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    {
      status: "ok",
      mode: process.env.E2E_TEST_MODE ? "e2e" : "default",
      timestamp: new Date().toISOString(),
      enrollmentMode: getOrganizationEnrollmentMode(),
      deploymentId: process.env.VERCEL_DEPLOYMENT_ID || null,
      source:
        process.env.LETS_ASSIST_BUILD_SHA ||
        process.env.VERCEL_GIT_COMMIT_SHA ||
        null,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
