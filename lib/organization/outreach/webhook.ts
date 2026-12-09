import "server-only";
import { getAdminClient } from "@/lib/supabase/admin";
import { resolveCsfCommunicationsEnvironment } from "@/services/csf-communications-environment";

/** Called only after the shared Resend handler verifies the complete raw envelope. */
export async function recordVerifiedOutreachEvent(input: {
  eventId: string;
  providerId: string | null;
  eventType: unknown;
  environment: string | null;
  organizationId: string | null;
  campaignId: string | null;
  deliveryId: string | null;
}) {
  if (!input.environment)
    return Response.json(
      { error: "Missing delivery environment." },
      { status: 422 },
    );
  if (input.environment !== resolveCsfCommunicationsEnvironment())
    return Response.json({ received: true });
  if (
    !input.organizationId ||
    !input.campaignId ||
    !input.deliveryId ||
    !input.providerId ||
    typeof input.eventType !== "string"
  ) {
    return Response.json(
      { error: "Invalid delivery receipt." },
      { status: 422 },
    );
  }
  if (
    ![
      "email.sent",
      "email.delivery_delayed",
      "email.delivered",
      "email.bounced",
      "email.failed",
      "email.complained",
      "email.suppressed",
    ].includes(input.eventType)
  )
    return Response.json({ received: true });
  const { error } = await getAdminClient().rpc(
    "record_organization_outreach_event",
    {
      p_org: input.organizationId,
      p_campaign: input.campaignId,
      p_delivery: input.deliveryId,
      p_event_id: input.eventId,
      p_provider: input.providerId,
      p_event: input.eventType,
    },
  );
  return error
    ? Response.json({ error: "Delivery receipt unavailable." }, { status: 503 })
    : Response.json({ received: true });
}
