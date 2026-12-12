import { createElement } from "react";
import Receipt from "@/emails/anonymous-signup-confirmation";
import { isCronBearerAuthorized } from "@/lib/cron/cron-auth";
import {
  digest,
  receiptCutoff,
  receiptProject,
  recipientDigest,
  reviewedLeaves,
  withinRecoveryWindow,
} from "@/lib/projects/late-guest-receipt";
import { getAdminClient } from "@/lib/supabase/admin";
import { sendEmail, shouldUseMailpitTransport } from "@/services/email";

export const runtime = "nodejs";
export const maxDuration = 45;
type LiveSignup = {
  id: string;
  project_id: string;
  organization_id: string;
  guest: { id: string; project_id: string; email: string; token: string };
  project: { id: string; organization_id: string };
};

export async function POST(request: Request) {
  if (
    process.env.VERCEL_ENV !== "production" ||
    !withinRecoveryWindow(Date.now()) ||
    shouldUseMailpitTransport()
  )
    return new Response(null, { status: 404 });
  if (
    !process.env.CRON_SECRET ||
    !isCronBearerAuthorized(request.headers.get("authorization"), [
      process.env.CRON_SECRET,
    ])
  )
    return new Response(null, { status: 401 });
  const body = await request.json().catch(() => null);
  if (
    !body ||
    typeof body.signup !== "string" ||
    !/^[a-f0-9-]{36}$/.test(body.signup) ||
    !reviewedLeaves(body.leaves)
  )
    return new Response(null, { status: 400 });
  const { data: row, error } = await getAdminClient({ timeoutMs: 8000 })
    .from("project_signups")
    .select(
      "id,project_id,organization_id,guest:anonymous_signups!project_signups_anonymous_id_fkey!inner(id,project_id,email,token),project:projects!project_signups_project_id_fkey!inner(id,organization_id,org:organizations!projects_organization_id_fkey!inner(verified))",
    )
    .eq("id", body.signup)
    .eq("status", "approved")
    .is("user_id", null)
    .lte("created_at", receiptCutoff)
    .not("guest.confirmed_at", "is", null)
    .is("guest.linked_user_id", null)
    .is("guest.email_opt_out_at", null)
    .eq("project.status", "upcoming")
    .eq("project.verification_method", "signup-only")
    .eq("project.org.verified", true)
    .maybeSingle<LiveSignup>();
  if (error) return new Response(null, { status: 503 });
  if (
    !row ||
    row.guest.project_id !== row.project_id ||
    row.project.id !== row.project_id ||
    row.organization_id !== row.project.organization_id ||
    digest(`${row.project_id}/${row.organization_id}`) !== receiptProject ||
    !row.guest.token ||
    !row.guest.email ||
    !body.leaves.includes(
      recipientDigest(row.guest.id, row.guest.email, row.id),
    )
  )
    return new Response(null, { status: 409 });
  const link = new URL(
    `/anonymous/${encodeURIComponent(row.guest.id)}`,
    "https://lets-assist.com",
  );
  link.searchParams.set("token", row.guest.token);
  const delivery = await sendEmail({
    to: row.guest.email.trim().toLowerCase(),
    subject: "Your Let's Assist guest signup is confirmed",
    react: createElement(Receipt, {
      alreadyConfirmed: true,
      minimalReceipt: true,
      anonymousProfileUrl: link.href,
      confirmationUrl: link.href,
      projectName: "",
      userName: "",
      projectDate: "",
      projectTime: "",
      slotLabel: "",
    }),
    type: "transactional",
    idempotencyKey: `anonymous-signup/${row.id}`,
    signal: AbortSignal.timeout(20000),
  });
  if (delivery.outcome !== "accepted" || delivery.transport !== "resend")
    return new Response(null, { status: 502 });
  return Response.json(
    { receipt: digest(delivery.messageId) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
