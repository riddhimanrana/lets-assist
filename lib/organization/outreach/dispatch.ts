import "server-only";

import { getAdminClient } from "@/lib/supabase/admin";
import { getInvitationBaseUrl } from "@/lib/organization/invitation-utils";
import { sendEmail, type SendEmailResult } from "@/services/email";
import { buildOrganizationSenderHeader } from "@/services/email-sender-identity";
import { resolveCsfCommunicationsEnvironment } from "@/services/csf-communications-environment";

interface Sending {
  state: "sending";
  deliveryId: string;
  claimId: string;
  organizationId: string;
  organizationName: string;
  campaignId: string;
  projectId: string;
  email: string;
  unsubscribeToken: string;
  subject: string;
  body: string;
}
type Claim = Sending | { state: "unknown" | "suppressed" } | null;

function settle(result: SendEmailResult) {
  switch (result.outcome) {
    case "accepted":
      return {
        p_state: "accepted",
        p_provider: result.messageId,
        p_code: result.transport,
        p_retry_after: null,
      };
    case "unknown_outcome":
      return {
        p_state: "unknown",
        p_provider: null,
        p_code: result.code,
        p_retry_after: null,
      };
    case "retryable_pre_send":
      return {
        p_state: "queued",
        p_provider: null,
        p_code: result.code,
        p_retry_after: result.retryAfterSeconds ?? null,
      };
    case "definitive_failure":
      return {
        p_state: "failed",
        p_provider: null,
        p_code: result.code,
        p_retry_after: null,
      };
    case "skipped":
      return {
        p_state: result.phase === "preference_check" ? "suppressed" : "failed",
        p_provider: null,
        p_code: result.code,
        p_retry_after: null,
      };
  }
}

interface OutreachQueue {
  rpc(
    name: string,
    args?: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: unknown }>;
}

export async function dispatchOutreach(
  client: OutreachQueue = getAdminClient({
    timeoutMs: 5000,
  }),
  send: typeof sendEmail = sendEmail,
) {
  const origin = new URL(getInvitationBaseUrl()).origin;
  const environment = resolveCsfCommunicationsEnvironment();
  const deadline = Date.now() + 40_000;
  let processed = 0;
  while (processed < 40 && Date.now() < deadline) {
    const { data, error } = await client.rpc(
      "claim_organization_outreach_email",
    );
    if (error) throw new Error("Outreach queue unavailable.");
    const claim = data as Claim;
    if (!claim) break;
    processed++;
    if (claim.state !== "sending") continue;

    const unsubscribe = new URL(
      `/unsubscribe/organization/${claim.unsubscribeToken}`,
      origin,
    ).href;
    const projectUrl = new URL(`/projects/${claim.projectId}`, origin).href;
    const sent = await send({
      to: claim.email,
      from: buildOrganizationSenderHeader(claim.organizationName),
      subject: claim.subject,
      text: [
        claim.body,
        projectUrl,
        `Unsubscribe from event announcements from ${claim.organizationName}: ${unsubscribe}`,
      ].join("\n\n"),
      type: "project_updates",
      headers: {
        "List-Unsubscribe": `<${unsubscribe}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
      tags: [
        { name: "source", value: "organization_outreach" },
        { name: "outreach_environment", value: environment },
        { name: "outreach_org", value: claim.organizationId },
        { name: "outreach_campaign", value: claim.campaignId },
        { name: "outreach_delivery", value: claim.deliveryId },
      ],
      idempotencyKey: `organization-event/${claim.deliveryId}`,
      signal: AbortSignal.timeout(8000),
    });
    const receipt = await client.rpc("settle_organization_outreach_email", {
      p_delivery: claim.deliveryId,
      p_claim: claim.claimId,
      ...settle(sent),
    });
    if (receipt.error)
      throw new Error("Outreach receipt could not be recorded.");
  }
  return { processed };
}
