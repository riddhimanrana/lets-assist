import { readSignedTag, readUuidTag } from "@/services/resend-webhook-tags";
import { safeConsole } from "@/lib/safe-console";
import { NextRequest, NextResponse } from "next/server";
import { Resend } from "resend";

import { resolveCsfCommunicationsEnvironment } from "@/services/csf-communications-environment";
import {
  readResendWebhookVerificationKeys,
  ResendWebhookKeyringConfigurationError,
} from "@/services/resend-webhook-keyring";

import {
  buildProviderEventMetadata,
  extractCsfRouting,
  isCsfSupportedEvent,
  quarantineCoordinate,
  resolveOccurredAt,
  resolveProviderMessageId,
  sha256Hex,
} from "./verified-event";
import {
  boundedSqlState,
  isQuarantineReasonCode,
  ledgerReasonCode,
  permanentQuarantineFault,
  thrownFaultKind,
  type CsfQuarantineReasonCode,
} from "./ledger-faults";
import {
  recordCsfProviderEvent,
  quarantineCsfProviderEvent,
} from "./provider-ledger";

/**
 * Resend webhook implementation for DVHS CSF durable communications.
 *
 * Ordering is the whole security property here:
 *
 *   1. require the three Svix headers, before any body is consumed,
 *   2. read the raw body as an exact string,
 *   3. verify the provider signature over THAT string,
 *   4. only then look at anything inside it.
 *
 * Step 1 exists so a request that cannot possibly verify is refused without
 * buffering an arbitrary payload from an unauthenticated caller. It reads no
 * body, so it cannot weaken step 3: the bytes handed to the verifier are still
 * the exact bytes that arrived, read once and inspected by nothing before it.
 *
 * Nothing in this file parses, routes on, or logs the payload before step 3.
 * The routing decision is taken from signed, allowlisted tags carried inside
 * the verified body -- never from a query parameter, header, or any other
 * caller-controlled channel outside the signature.
 *
 * PII: recipient addresses, sender addresses, subjects, bodies, and the raw
 * provider payload are never logged. Only the SHA-256 of the exact raw body is
 * persisted, alongside allowlisted operational scalars.
 */

/**
 * Central log policy keeps reviewed event types and outcomes. Provider and
 * tenant coordinates remain in the restricted ledger, outside application logs.
 */
function logWebhook(
  level: "info" | "error",
  message: string,
  fields: Record<string, string | number | boolean | null | undefined>,
): void {
  const line = { scope: "resend.webhook", ...fields };
  if (level === "error") {
    safeConsole.error(message, line);
  } else {
    safeConsole.info(message, line);
  }
}

export async function POST(req: NextRequest) {
  let webhookKeys;
  try {
    webhookKeys = readResendWebhookVerificationKeys();
  } catch (error) {
    if (!(error instanceof ResendWebhookKeyringConfigurationError)) throw error;
    logWebhook("error", "Resend webhook keyring is invalid.", {
      alertCode: "resend_webhook_keyring_invalid",
      variable: "RESEND_WEBHOOK_SECRET_KEYRING",
    });
    return NextResponse.json(
      { error: "Webhook receiver unavailable." },
      { status: 500 },
    );
  }

  // VERIFICATION NEEDS THE WEBHOOK SECRET AND NOTHING ELSE.
  //
  // Resend's `webhooks.verify()` is a pure local Svix HMAC over the raw body; it
  // never touches the API key or the network. A deployment configured only to
  // RECEIVE webhooks therefore has everything it needs, and requiring
  // RESEND_API_KEY here would reject every legitimate event over a credential
  // that plays no part in verifying or storing one.
  //
  // The cost of getting this wrong is not a single lost event. Resend delivers at
  // least once and retries anything that is not a 200, so an endpoint that 4xxs
  // on a missing SEND credential does not fail quietly -- it fails repeatedly,
  // turning a configuration gap into a growing redelivery backlog while never
  // recording the evidence it was retrying to deliver.
  //
  // A missing WEBHOOK secret is different, and answers 500 below on purpose: that
  // is a real server-side fault, and being retried is exactly what we want, so the
  // event is still deliverable once an operator supplies the secret.
  if (webhookKeys.length === 0) {
    // The BODY is opaque, the log line is not. This is the first statement in the
    // handler -- it runs before the header check and before verification -- so
    // any unauthenticated caller reaches it by POSTing an empty body. Naming the
    // environment variable in the response told them which one is missing; every
    // other error string on this route is deliberately opaque for the same
    // reason. The 500 stays: it is a real server fault, and Resend retrying is
    // what keeps the event deliverable once an operator supplies the secret.
    logWebhook("error", "Resend webhook secret is not configured.", {
      alertCode: "resend_webhook_secret_missing",
      variable: "RESEND_WEBHOOK_SECRET",
    });
    return NextResponse.json(
      { error: "Webhook receiver unavailable." },
      { status: 500 },
    );
  }

  // Step 1: the required Svix headers, BEFORE the body is consumed.
  //
  // A request missing any of the three cannot be verified no matter what it
  // carries, so reading its body first would mean buffering an arbitrary,
  // unauthenticated payload from any caller purely to discard it. Checking the
  // headers first makes an obviously unverifiable request cost a few header
  // lookups instead.
  //
  // This reordering does NOT weaken the verification contract below: nothing here
  // parses, hashes, logs, or routes anything, and once the headers exist the body
  // is still read exactly once, as a string, and handed to the verifier byte for
  // byte before anything else looks at it.
  const signature = req.headers.get("svix-signature");
  const timestamp = req.headers.get("svix-timestamp");
  const id = req.headers.get("svix-id");

  if (!signature || !timestamp || !id) {
    return NextResponse.json(
      { error: "Missing webhook headers." },
      { status: 400 },
    );
  }

  // Step 2: the exact bytes, as a string. Nothing is parsed yet.
  const payload = await req.text();

  /**
   * `svix-id` IS ATTACKER-CONTROLLED UNTIL THE SIGNATURE CHECKS OUT.
   *
   * Anyone can POST here with any header, so logging the raw value before
   * verification lets an unauthenticated caller write chosen text into our logs --
   * useful for log injection, for poisoning a grep, or simply for noise. A one-way
   * digest still correlates a rejected attempt across log lines without echoing
   * what the caller supplied.
   */
  const providerEventDigest = sha256Hex(id).slice(0, 16);

  // The constructor throws without a key, and only the local verifier is used
  // below, so a placeholder keeps webhook receipt independent of send credentials.
  // No method on this instance that touches the network is ever called.
  const resend = new Resend("re_local_verification_only");

  // Step 3: verify. An unverified body is never inspected, hashed for storage,
  // routed, or logged.
  let event: unknown;
  let signatureKeyId: string | null = null;
  for (const key of webhookKeys) {
    try {
      event = resend.webhooks.verify({
        payload,
        headers: { id, timestamp, signature },
        webhookSecret: key.secret,
      });
      signatureKeyId = key.id;
      break;
    } catch {
      // Try the next retained key. No request content is inspected yet.
    }
  }
  if (!signatureKeyId) {
    // Deliberately carries neither the error nor any payload fragment nor the raw
    // envelope id: an attacker controls every one of those on a request that fails
    // verification.
    logWebhook("error", "Rejected unverified Resend webhook.", {
      alertCode: "resend_webhook_signature_failure",
      providerEventDigest,
    });
    return NextResponse.json(
      { error: "Invalid webhook signature." },
      { status: 400 },
    );
  }

  // Step 4: everything below runs only on verified content.
  const eventType = (event as { type?: unknown })?.type;
  if (readSignedTag(event, "source") === "organization_outreach") {
    const { recordVerifiedOutreachEvent } =
      await import("@/lib/organization/outreach/webhook");
    return recordVerifiedOutreachEvent({
      eventId: id,
      providerId: resolveProviderMessageId(event),
      eventType,
      environment: readSignedTag(event, "outreach_environment"),
      organizationId: readUuidTag(event, "outreach_org"),
      campaignId: readUuidTag(event, "outreach_campaign"),
      deliveryId: readUuidTag(event, "outreach_delivery"),
    });
  }
  const routing = extractCsfRouting(event);

  // The digest is over the exact verified string, so the stored evidence can be
  // re-verified later without keeping the message itself.
  const rawBodyHash = sha256Hex(payload);
  const boundedEventType =
    typeof eventType === "string" &&
    eventType.length > 0 &&
    eventType.length <= 100
      ? eventType
      : null;

  /**
   * The ONLY event-type value permitted to leave this handler.
   *
   * A VERIFIED SIGNATURE PROVES ORIGIN, NOT SAFETY. `boundedEventType` is bounded
   * in length and nothing else: it is attacker-influenced text from the request
   * body, and a valid signature only proves Resend relayed it. Bounded is not
   * sanitized. Passing it through meant an unmodelled type reached a durable
   * `reason_detail`, the quarantine row's `event_type` column, and a structured
   * log line verbatim -- so a value carrying control characters could corrupt a
   * log pipeline or a terminal, and one shaped like an address could plant text
   * that reads as recipient data inside an audit record that promises it holds
   * none.
   *
   * A SUPPORTED type is safe by construction: it is compared against
   * CSF_SUPPORTED_EVENT_TYPES, so what survives is one of this module's own
   * closed tokens, not the caller's string. Anything else collapses to the fixed
   * token `unsupported`. The event is still quarantined, still durable, still on
   * a worklist -- an operator reads the envelope id and goes to the provider's
   * own dashboard for the literal type, which is where unbounded provider text
   * belongs.
   */
  const safeEventType: string | null = isCsfSupportedEvent(boundedEventType)
    ? boundedEventType
    : boundedEventType === null
      ? null
      : "unsupported";

  /**
   * Durably capture a signed event we cannot route or apply, then acknowledge.
   *
   * RESEND EXPECTS HTTP 200 AND RETRIES EVERY OTHER RESPONSE. The previous 409 was
   * written on the assumption that a 4xx tells the provider to stop; it does not. A
   * signed event we kept refusing came back on a retry schedule forever, failed
   * identically each time, and -- because nothing was ever written -- did so
   * invisibly.
   *
   * The status is 200 exactly, not merely a 2xx. That distinction is load-bearing:
   * under this contract a 202 or 204 is not an acknowledgement either, so an
   * "acknowledge without a body" tidy-up here would silently restore the same
   * retry loop this branch exists to end.
   *
   * So the fault is made durable first and acknowledged second. 200 here does not
   * mean "applied": it means "we have taken responsibility for this event and an
   * operator can see it". If the quarantine write itself fails we return 5xx,
   * because then we genuinely have not -- and being retried is then the correct
   * outcome.
   */
  async function quarantineAndAcknowledge(
    reasonCode: CsfQuarantineReasonCode,
    detail: string,
  ): Promise<NextResponse> {
    const quarantineProviderEventId = quarantineCoordinate(
      "provider_event",
      id!,
    )!;
    const quarantineProviderMessageId = quarantineCoordinate(
      "provider_message",
      resolveProviderMessageId(event),
    );

    // FAIL CLOSED ON A CODE THE SQL CONTRACT DOES NOT ADMIT.
    //
    // The parameter is typed, so this is unreachable from this module -- but the
    // cost of being wrong is asymmetric and silent. An unadmitted code makes the
    // RPC raise, which this function reports as a quarantine outage: 503, and
    // Resend retries forever while nothing is ever written. Refusing to make the
    // call at all produces the same 503 without a pointless round trip, and logs
    // a code an operator can actually search for.
    if (!isQuarantineReasonCode(reasonCode)) {
      logWebhook(
        "error",
        "CSF webhook quarantine refused an unmodelled reason.",
        {
          providerEventId: quarantineProviderEventId,
          eventType: safeEventType,
          reasonCode,
        },
      );
      return NextResponse.json(
        { error: "Webhook quarantine unavailable." },
        { status: 503 },
      );
    }

    try {
      const { data, error } = await quarantineCsfProviderEvent({
        providerEventId: quarantineProviderEventId,
        rawBodyHash,
        reasonCode,
        reasonDetail: detail,
        // The closed token, never the caller's string. See safeEventType.
        eventType: safeEventType,
        providerMessageId: quarantineProviderMessageId,
        claimedOrganizationId: routing.organizationId,
        claimedAttemptId: routing.attemptId,
        claimedCampaignId: routing.campaignId,
      });

      if (error) {
        logWebhook("error", "CSF webhook quarantine failed.", {
          providerEventId: quarantineProviderEventId,
          eventType: safeEventType,
          reasonCode,
          quarantineFailureCode: ledgerReasonCode(error),
          sqlstate: boundedSqlState(error.code),
        });
        // Not durable, so not acknowledged. A retry is exactly what we want.
        return NextResponse.json(
          { error: "Webhook quarantine unavailable." },
          { status: 503 },
        );
      }

      const captured = (data ?? {}) as {
        quarantineId?: string;
        occurrenceCount?: number;
        firstCapture?: boolean;
        conflict?: boolean;
      };

      logWebhook("info", "Quarantined signed CSF webhook.", {
        providerEventId: quarantineProviderEventId,
        eventType: safeEventType,
        reasonCode,
        firstCapture: captured.firstCapture ?? false,
        occurrenceCount: captured.occurrenceCount ?? 1,
        conflict: captured.conflict ?? false,
      });

      return NextResponse.json({
        received: true,
        csf: true,
        quarantined: true,
        reasonCode,
      });
    } catch (error) {
      logWebhook("error", "CSF webhook quarantine threw.", {
        providerEventId: quarantineProviderEventId,
        reasonCode,
        faultKind: thrownFaultKind(error),
      });
      return NextResponse.json(
        { error: "Webhook quarantine unavailable." },
        { status: 503 },
      );
    }
  }

  const claimsCsf = routing.claimsCsf;

  // RESEND WEBHOOK SUBSCRIPTIONS ARE ACCOUNT-WIDE. Both the Production and
  // Development endpoints receive the same signed event, so the provider
  // payload carries the backend coordinate that authored it. A foreign event is
  // valid CSF evidence, just not evidence for this database; acknowledge it
  // without creating a false quarantine row or attempting a cross-environment
  // organization lookup.
  //
  // THIS RUNS BEFORE THE UNROUTABLE-TENANT QUARANTINE, not after it. When it ran
  // after, an event whose organization tag was corrupt never reached this gate:
  // it was quarantined first, in every environment that received it, and the
  // isolation contract -- exactly one backend records each signed event -- held
  // only for events that were already routable. A poison event is precisely the
  // kind that should not be filed three times.
  //
  // Missing coordinates keep the legacy behavior below. That preserves events
  // created before this tag existed while every new campaign is required to
  // carry it by the canonical provider-request builder.
  if (claimsCsf && routing.environment !== null) {
    let currentEnvironment: string;
    try {
      currentEnvironment = resolveCsfCommunicationsEnvironment();
    } catch {
      logWebhook(
        "error",
        "CSF webhook could not resolve its current environment.",
        {
          providerEventId: id,
          eventType: safeEventType,
        },
      );
      return NextResponse.json(
        { error: "Webhook environment is not configured." },
        { status: 503 },
      );
    }

    if (routing.environment !== currentEnvironment) {
      logWebhook("info", "Acknowledged CSF webhook for another environment.", {
        providerEventId: id,
        eventType: safeEventType,
        csf: true,
      });
      return NextResponse.json({
        received: true,
        csf: true,
        foreignEnvironment: true,
      });
    }
  }

  // A SIGNED CSF-TAGGED EVENT WE CANNOT ROUTE IS CSF POISON, NOT SOMEBODY ELSE'S
  // EVENT.
  //
  // The plugin tag says this came from us. If the tenant tag is missing or
  // malformed, discarding it as "non-CSF" throws away the only record that our own
  // send produced an unroutable event -- and the tenant tag is exactly the field a
  // bug or a tampered integration would corrupt. It is quarantined with a null
  // organization, because no evidence proves one -- but with whatever attempt and
  // campaign coordinates the signed body did carry, which is what makes the row
  // something an officer can act on.
  if (claimsCsf && !routing.organizationId) {
    return quarantineAndAcknowledge(
      "unroutable_tenant",
      "signed CSF event carried a missing or malformed organization tag",
    );
  }

  if (!routing.isCsf || !routing.organizationId) {
    // Genuinely another product's signed event. Acknowledged, not persisted.
    // Another product's event type is no more trustworthy than ours, and we model
    // it even less. It gets the same closed treatment.
    logWebhook("info", "Acknowledged non-CSF Resend webhook.", {
      providerEventId: id,
      eventType: safeEventType ?? "unknown",
      csf: false,
    });
    return NextResponse.json({ received: true, csf: false });
  }

  if (!boundedEventType) {
    // Signed, ours, and shapeless. Durable evidence beats a 400 the provider would
    // retry forever.
    return quarantineAndAcknowledge(
      "malformed_event_shape",
      "signed CSF event carried no usable event type",
    );
  }

  if (!isCsfSupportedEvent(boundedEventType)) {
    // A signed CSF event of a type this ledger does not model. The database would
    // retain it as inert evidence, but quarantining names it explicitly so a new
    // provider event type shows up on a worklist instead of silently doing nothing.
    //
    // THE DIAGNOSTIC IS STATIC. It used to interpolate the supplied type into a
    // durable reason_detail -- the one column on this row that an operator reads
    // as prose, in a table whose contract is that it holds no unbounded provider
    // text. The reason code and the envelope id are what make this triageable;
    // the literal type is available from the provider's own dashboard.
    return quarantineAndAcknowledge(
      "unsupported_event_shape",
      "signed CSF event type is not modelled by this ledger",
    );
  }

  // Verified envelope identities remain in the restricted ledger.
  //
  // And past the allowlist guard above, boundedEventType is provably one of
  // CSF_SUPPORTED_EVENT_TYPES -- this module's own closed token, equal to
  // safeEventType -- so the remaining uses below carry no caller-supplied text.
  try {
    const { data, error } = await recordCsfProviderEvent({
      organizationId: routing.organizationId,
      providerEventId: id,
      eventType: boundedEventType,
      providerMessageId: resolveProviderMessageId(event),
      occurredAt: resolveOccurredAt(event),
      rawBodyHash,
      signatureKeyId,
      metadata: buildProviderEventMetadata(event, routing),
      attemptId: routing.attemptId,
      campaignId: routing.campaignId,
    });

    if (error) {
      // One lookup drives all three: whether this is permanent, the code it
      // quarantines under, and the sentence that travels with it. They cannot
      // disagree because they are the same row.
      const fault = permanentQuarantineFault(error);
      const classification: "permanent" | "retryable" = fault
        ? "permanent"
        : "retryable";

      logWebhook("error", "CSF provider event was refused by the ledger.", {
        providerEventId: id,
        eventType: boundedEventType,
        organizationId: routing.organizationId,
        // A slug from this module's own closed list -- never the database's own
        // sentence, which can interpolate a coordinate or arrive from a layer
        // this repository did not author. See ledgerReasonCode().
        reasonCode: fault?.code ?? "unclassified_ledger_failure",
        sqlstate: boundedSqlState(error.code),
        classification,
      });

      if (fault) {
        // A permanent application conflict -- a replayed envelope carrying
        // different immutable evidence, contradictory routing tags, a coordinate
        // owned by another tenant, or one that does not exist here. Retrying
        // cannot fix any of them, and anything other than a 200 would make Resend
        // retry anyway, so the conflict itself becomes the durable record -- filed
        // under the reason actually derived, with the sentence that matches it.
        return quarantineAndAcknowledge(fault.code, fault.detail);
      }

      // Storage outage, schema drift, or anything unclassified: ask for a retry.
      return NextResponse.json(
        { error: "Webhook ledger unavailable." },
        { status: 503 },
      );
    }

    const result = (data ?? {}) as {
      duplicate?: boolean;
      processingState?: string;
      reductionApplied?: boolean;
    };

    logWebhook("info", "Recorded CSF provider event.", {
      providerEventId: id,
      eventType: boundedEventType,
      organizationId: routing.organizationId,
      duplicate: result.duplicate ?? false,
      processingState: result.processingState ?? "unknown",
      reductionApplied: result.reductionApplied ?? false,
    });

    // An exact duplicate is a success: the ledger already holds this evidence.
    return NextResponse.json({
      received: true,
      csf: true,
      duplicate: result.duplicate ?? false,
      processingState: result.processingState ?? null,
    });
  } catch (error) {
    // A thrown transport or runtime fault is never a conflict. 5xx so the provider
    // retries once we are healthy again.
    logWebhook("error", "Failed to record CSF provider event.", {
      providerEventId: id,
      eventType: boundedEventType,
      organizationId: routing.organizationId,
      faultKind: thrownFaultKind(error),
    });
    return NextResponse.json(
      { error: "Webhook processing failed." },
      { status: 503 },
    );
  }
}
