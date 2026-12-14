import { cronAuthShapeProbe } from "@/lib/cron/auth-shape-probe";
import { isCronBearerAuthorized, cronTokens } from "@/lib/cron/cron-auth";
import { dispatchOutreach } from "@/lib/organization/outreach/dispatch";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  if (
    !isCronBearerAuthorized(
      request.headers.get("authorization"),
      cronTokens(process.env.ORGANIZATION_OUTREACH_WORKER_TOKEN),
    )
  ) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const probe = cronAuthShapeProbe("organization-outreach", request);
  if (probe) return probe;
  if (process.env.ORGANIZATION_OUTREACH_WORKER_ENABLED !== "true")
    return Response.json({ enabled: false });
  try {
    return Response.json({ enabled: true, ...(await dispatchOutreach()) });
  } catch {
    return Response.json(
      { error: "Outreach worker could not finish." },
      { status: 503 },
    );
  }
}
export const POST = GET;
