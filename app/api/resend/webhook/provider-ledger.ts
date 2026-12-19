import type { LedgerError } from "./ledger-faults";

/**
 * Durably record one signed event that cannot be routed or applied.
 *
 * Lazily imported for the same reason as the ledger binding: `@/lib/plugins/supabase`
 * pulls in `server-only`.
 */
export async function quarantineCsfProviderEvent(input: {
  providerEventId: string;
  rawBodyHash: string;
  reasonCode: string;
  reasonDetail: string;
  eventType: string | null;
  providerMessageId: string | null;
  claimedOrganizationId: string | null;
  claimedAttemptId: string | null;
  claimedCampaignId: string | null;
}): Promise<{ error: LedgerError | null; data: unknown }> {
  const { createPluginAdminClient } = await import("@/lib/plugins/supabase");
  const pluginDb = createPluginAdminClient();

  const { data, error } = await pluginDb.rpc(
    "csf_quarantine_communication_webhook",
    {
      p_provider_event_id: input.providerEventId,
      p_raw_body_hash: input.rawBodyHash,
      p_reason_code: input.reasonCode,
      p_reason_detail: input.reasonDetail,
      p_event_type: input.eventType,
      p_provider_message_id: input.providerMessageId,
      p_claimed_organization_id: input.claimedOrganizationId,
      p_claimed_attempt_id: input.claimedAttemptId,
      p_claimed_campaign_id: input.claimedCampaignId,
    },
  );

  return {
    data,
    error: error
      ? {
          message: error.message,
          code: typeof error.code === "string" ? error.code : null,
        }
      : null,
  };
}

/**
 * Indirection so the focused tests can exercise the route without a Supabase
 * client. The real implementation is imported lazily: `@/lib/plugins/supabase`
 * pulls in `server-only`, which must not load in a plain unit-test process
 * unless that test asks for it.
 */
export async function recordCsfProviderEvent(input: {
  organizationId: string;
  providerEventId: string;
  eventType: string;
  providerMessageId: string | null;
  occurredAt: string | null;
  rawBodyHash: string;
  signatureKeyId: string | null;
  metadata: Record<string, string | number | boolean>;
  attemptId: string | null;
  campaignId: string | null;
}): Promise<{ error: LedgerError | null; data: unknown }> {
  const { createPluginAdminClient } = await import("@/lib/plugins/supabase");
  const pluginDb = createPluginAdminClient();

  const { data, error } = await pluginDb.rpc(
    "csf_record_communication_provider_event",
    {
      p_organization_id: input.organizationId,
      p_provider_event_id: input.providerEventId,
      p_event_type: input.eventType,
      p_provider_message_id: input.providerMessageId,
      p_occurred_at: input.occurredAt,
      p_raw_body_hash: input.rawBodyHash,
      p_signature_verified: true,
      p_signature_scheme: "svix",
      p_signature_key_id: input.signatureKeyId,
      p_metadata: input.metadata,
      p_attempt_id: input.attemptId,
      p_campaign_id: input.campaignId,
    },
  );

  return {
    data,
    error: error
      ? {
          message: error.message,
          // PostgREST surfaces the raw SQLSTATE, which is how a structured
          // classification stays independent of exception wording.
          code: typeof error.code === "string" ? error.code : null,
        }
      : null,
  };
}
