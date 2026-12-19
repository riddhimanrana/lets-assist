import {
  readSignedTag,
  readUuidTag,
  type LegacySignedTag,
} from "@/services/resend-webhook-tags";
import { createHash } from "node:crypto";

// Only consume events after verification of the raw request body.
/** Signed tag that marks an event as belonging to the DVHS CSF plugin. */
export const CSF_PLUGIN_TAG = "csf_plugin";
export const CSF_PLUGIN_TAG_VALUE = "dvhs_csf";
/** Signed tag carrying the owning organization. */
export const CSF_ORGANIZATION_TAG = "csf_organization_id";
/** Signed tag carrying the campaign coordinate. */
export const CSF_CAMPAIGN_TAG = "csf_campaign_id";
/**
 * Signed tag carrying the dispatch attempt. This is what makes a webhook that
 * arrives BEFORE the worker's own settlement recoverable: the ledger can bind the
 * provider message identity to the right attempt and delivery without reading a
 * single byte of message content or a recipient address.
 */
export const CSF_ATTEMPT_TAG = "csf_attempt_id";
/** Signed tag carrying the Supabase backend that owns the ledger row. */
export const CSF_ENVIRONMENT_TAG = "csf_environment";
/** Signed tag carrying the broadcast topic, when the send was a broadcast. */
export const CSF_TOPIC_TAG = "csf_topic_key";

/**
 * Provider event types the CSF ledger models. Anything else that is signed and
 * CSF-tagged is still recorded -- the database keeps unknown types as evidence
 * and refuses to let them mutate delivery state -- so this list exists only to
 * decide what is worth sending on, not to gate correctness.
 */
export const CSF_SUPPORTED_EVENT_TYPES = [
  "email.sent",
  "email.delivered",
  "email.bounced",
  "email.complained",
  "email.failed",
  "email.suppressed",
  "email.delivery_delayed",
] as const;

export type CsfRouting = {
  isCsf: boolean;
  /**
   * The signed plugin tag says this event came from CSF, regardless of whether
   * the tenant tag survived. `isCsf` additionally requires a routable tenant.
   */
  claimsCsf: boolean;
  organizationId: string | null;
  campaignId: string | null;
  attemptId: string | null;
  environment: string | null;
  topicKey: string | null;
};

/** SHA-256 of the exact raw request body, hex encoded. */
export function sha256Hex(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

type QuarantineCoordinateKind = "provider_event" | "provider_message";

/**
 * Bound a verified provider coordinate before it reaches quarantine storage.
 *
 * Provider identifiers are opaque strings and may grow beyond the quarantine
 * table's 255-character contract. Quarantine must still be able to durably
 * acknowledge that signed poison instead of throwing and creating a permanent
 * provider retry loop. A domain-separated digest preserves deterministic
 * correlation while keeping the raw opaque identifier out of the worklist and
 * structured quarantine logs.
 */
export function quarantineCoordinate(
  kind: QuarantineCoordinateKind,
  value: string | null,
): string | null {
  if (value === null) return null;

  const prefix = kind === "provider_event" ? "qevt_sha256_" : "qmsg_sha256_";
  return `${prefix}${sha256Hex(`${kind}\u0000${value}`)}`;
}

export function isCsfSupportedEvent(eventType: unknown): boolean {
  return (
    typeof eventType === "string" &&
    (CSF_SUPPORTED_EVENT_TYPES as readonly string[]).includes(eventType)
  );
}

/**
 * Decide whether a verified event belongs to CSF, using only tags that were
 * inside the signed body. A caller cannot route its own event into a tenant by
 * appending `?org=` to the URL, because nothing here reads the URL.
 *
 * The attempt and campaign coordinates are forwarded so the ledger can validate
 * them against the organization it already trusts. They are hints for routing,
 * never authority: the database re-resolves both tenant-scoped and refuses a pair
 * that disagrees.
 */
export function extractCsfRouting(event: unknown): CsfRouting {
  const organizationId = readUuidTag(event, CSF_ORGANIZATION_TAG);
  const topicKey = readSignedTag(event, CSF_TOPIC_TAG);

  // THE TENANT TAG IS NOT A PRECONDITION FOR READING THE OTHER COORDINATES.
  //
  // These were all gated on `isCsf`, which requires a well-formed organization
  // tag -- so in the one case where the organization tag is the corrupt field,
  // every other coordinate was discarded too. That is exactly backwards. The
  // unroutable-tenant quarantine exists to preserve the evidence that our own
  // send produced an unroutable event, and it was landing rows with an envelope
  // id, a body hash, and nothing that names the delivery, even when the attempt
  // and campaign tags were present and already UUID-validated. The environment
  // tag went with them, so a foreign backend's poison event was quarantined in
  // every environment that received it rather than only in the one that sent it.
  //
  // The plugin tag alone decides whether these belong to us. Each coordinate is
  // still independently validated -- UUID shape here, tenant re-resolution in the
  // database -- and the ledger treats all of them as untrusted claims either way.
  const claimsCsf = readsCsfPluginTag(event);
  const isCsf = claimsCsf && organizationId !== null;

  return {
    isCsf,
    claimsCsf,
    organizationId: isCsf ? organizationId : null,
    campaignId: claimsCsf ? readUuidTag(event, CSF_CAMPAIGN_TAG) : null,
    attemptId: claimsCsf ? readUuidTag(event, CSF_ATTEMPT_TAG) : null,
    environment: claimsCsf ? readSignedTag(event, CSF_ENVIRONMENT_TAG) : null,
    topicKey: claimsCsf && topicKey ? topicKey : null,
  };
}

export function resolveProviderMessageId(event: unknown): string | null {
  const emailId = (event as { data?: { email_id?: unknown } })?.data?.email_id;
  return typeof emailId === "string" && emailId.length > 0 ? emailId : null;
}

/**
 * The provider occurrence time, or null when the provider did not supply one.
 * Null is meaningful: the database records such an event as evidence but never
 * lets it move delivery truth, because it cannot be ordered against what is
 * already recorded.
 */
export function resolveOccurredAt(event: unknown): string | null {
  const envelope = event as {
    created_at?: unknown;
    data?: { created_at?: unknown };
  };
  const raw = envelope?.created_at ?? envelope?.data?.created_at;
  if (typeof raw !== "string" || raw.length === 0) return null;

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;

  return parsed.toISOString();
}

/**
 * The one documented `email.suppressed` subtype, exact and case-sensitive.
 *
 * https://resend.com/docs/webhooks/emails/suppressed
 *
 * Resend types `EmailSuppressed.type` as a plain `string`, not an enum (resend
 * 6.18.1), so this is a value the provider may extend at any time. That is
 * precisely why the comparison lives in SQL against this exact literal and why
 * anything else is treated as unrecognized rather than guessed at.
 */
export const RESEND_ACCOUNT_SUPPRESSION_TYPE = "OnAccountSuppressionList";

/**
 * A provider token we are willing to persist: ASCII, 1-64 characters, starting
 * with a letter.
 *
 * Anchored with `^`/`$` and no `m` flag, so in JavaScript this matches the whole
 * string with no trailing-newline exception. `[A-Za-z]` is ASCII-only, so a
 * Cyrillic or fullwidth confusable never satisfies it.
 */
const PROVIDER_TOKEN_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

/** What we persist when the provider gave us anything that is not a token. */
export const UNKNOWN_PROVIDER_TOKEN = "Unknown";

/**
 * Read `data.suppressed.type` and nothing else.
 *
 * `data.suppressed.message` IS DELIBERATELY NEVER READ. It is provider free text:
 * it can contain the recipient's address, the documented token itself, SQL-shaped
 * text, and log-injection control characters. Retaining it -- in metadata, in a
 * hashed operator reason, in a log line, or as a classification input -- would
 * hand an outside party a channel into our own audit trail. There is no code path
 * from that field to anywhere, and this function is the reason.
 *
 * Classification is likewise never derived from `broadcast_id`, the provider
 * topic, the CSF topic tag, or a case-folded subtype. Only this one field, only
 * as an exact bounded token.
 *
 * Anything that is not a well-formed token -- missing, null, a number, an object,
 * an array, overlong, padded, control-bearing, or Unicode-confusable -- becomes
 * the fixed literal `Unknown`. Persisting `Unknown` rather than omitting the key
 * is deliberate: "we looked and it was not a token" and "we never looked" must be
 * distinguishable to whoever reads this evidence later.
 */
/**
 * The bounce types Resend documents, exact and case-sensitive.
 *
 * https://resend.com/docs/webhooks/emails/bounced
 *
 * The installed SDK types this field as a bare `string`, so the provider may
 * extend it. That is why the reviewed set lives here and anything outside it
 * becomes `Unknown` rather than being passed through: the database decides how
 * long to block a real address from this value, and an unreviewed token must
 * never reach that decision.
 */
export const RESEND_BOUNCE_TYPES = [
  "Permanent",
  "Transient",
  "Undetermined",
] as const;

/**
 * Read `data.bounce.type` as a reviewed, exact token.
 *
 * Previously this went through a generic `slice(0, 200)`, so any 200-character
 * prefix of anything the provider sent -- an address, a paragraph of prose, SQL,
 * control bytes -- was persisted and then interpolated into a durable
 * operator-facing safety reason. Exactness is the whole contract: no trimming, no
 * case folding, no alias.
 */
export function resolveBounceType(event: unknown): string {
  const type = (event as { data?: { bounce?: { type?: unknown } } })?.data
    ?.bounce?.type;
  if (typeof type !== "string") return UNKNOWN_PROVIDER_TOKEN;
  return (RESEND_BOUNCE_TYPES as readonly string[]).includes(type)
    ? type
    : UNKNOWN_PROVIDER_TOKEN;
}

/**
 * Read `data.bounce.subType` as a bounded token, and never classify on it.
 *
 * Resend's subtype values are provider-evolving strings with no documented closed
 * set, so there is no reviewed vocabulary to pin them against. Rather than invent
 * one, this keeps the subtype as diagnostic evidence only: it is bounded to the
 * same ASCII token shape as every other provider token, and NOTHING in the
 * database reads it to decide anything. An address block is decided by
 * `bounceType` alone.
 *
 * That bound is what keeps a confusable, padded, newline-bearing, NUL-bearing,
 * escape-bearing, address-shaped, SQL-shaped, or overlong value from surviving:
 * none of them is a token, so all of them become `Unknown`.
 */
export function resolveBounceSubtype(event: unknown): string {
  const bounce = (
    event as {
      data?: { bounce?: { subType?: unknown; sub_type?: unknown } };
    }
  )?.data?.bounce;
  const subtype = bounce?.subType ?? bounce?.sub_type;
  if (typeof subtype !== "string") return UNKNOWN_PROVIDER_TOKEN;
  return PROVIDER_TOKEN_PATTERN.test(subtype)
    ? subtype
    : UNKNOWN_PROVIDER_TOKEN;
}

export function resolveSuppressionType(event: unknown): string {
  const suppressed = (event as { data?: { suppressed?: unknown } })?.data
    ?.suppressed;

  if (typeof suppressed !== "object" || suppressed === null) {
    return UNKNOWN_PROVIDER_TOKEN;
  }
  if (Array.isArray(suppressed)) return UNKNOWN_PROVIDER_TOKEN;

  const type = (suppressed as { type?: unknown }).type;
  if (typeof type !== "string") return UNKNOWN_PROVIDER_TOKEN;

  return PROVIDER_TOKEN_PATTERN.test(type) ? type : UNKNOWN_PROVIDER_TOKEN;
}

function boundedScalar(value: unknown): string | number | boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") return value.slice(0, 200);
  return null;
}

/**
 * Allowlisted operational metadata. Deliberately built by naming each field
 * rather than by filtering the payload, so a new provider field can never
 * arrive here by default. Keys match the database allowlist, which compares
 * names with case and punctuation removed.
 *
 * Message content -- subject, body, snippets, headers, attachments, and the
 * `bounce.message` free-text field -- is never copied.
 */
export function buildProviderEventMetadata(
  event: unknown,
  routing: CsfRouting,
): Record<string, string | number | boolean> {
  const data = (event as { data?: Record<string, unknown> })?.data ?? {};
  const eventType = (event as { type?: unknown })?.type;

  const candidates: Record<string, unknown> = {
    emailId: data.email_id,
    broadcastId: data.broadcast_id,
    topicKey: routing.topicKey,
    // ALWAYS PRESENT ON A BOUNCE EVENT, EVEN WHEN UNREVIEWED, for the same
    // reason as suppressionType below: "the provider sent a type we do not
    // model" must be a recorded fact rather than an absence. bounceType decides
    // how long a real address stays blocked, so only a reviewed exact literal
    // reaches it; bounceSubtype is bounded diagnostic evidence that nothing
    // classifies on.
    ...(eventType === "email.bounced"
      ? {
          bounceType: resolveBounceType(event),
          bounceSubtype: resolveBounceSubtype(event),
        }
      : {}),
    // ALWAYS PRESENT ON A SUPPRESSION EVENT, EVEN WHEN UNRECOGNIZED.
    //
    // The database decides what an address-level block means from this key
    // alone, and only the exact literal above earns one. Emitting `Unknown`
    // rather than omitting the key makes "the provider sent a subtype we do not
    // model" a recorded fact instead of an absence, which is what the SQL
    // escalation path and any later audit both need.
    //
    // Note the key is `suppressionType`, not `suppressionReason`: a *Reason* key
    // invites somebody to put the provider's free-text message in it.
    ...(eventType === "email.suppressed"
      ? { suppressionType: resolveSuppressionType(event) }
      : {}),
  };

  const metadata: Record<string, string | number | boolean> = {};
  for (const [key, raw] of Object.entries(candidates)) {
    const scalar = boundedScalar(raw);
    if (scalar !== null) metadata[key] = scalar;
  }

  return metadata;
}

/**
 * Whether the signed body claims to be ours.
 *
 * Read separately from full routing because the plugin tag and the tenant tag fail
 * independently: a signed event can say "I am DVHS CSF" while carrying a corrupt
 * organization tag, and that combination is CSF poison rather than another product's
 * traffic. Discarding it would delete the only evidence that our own send produced
 * an unroutable event.
 */
export function readsCsfPluginTag(event: unknown): boolean {
  const tags = (event as { data?: { tags?: unknown } })?.data?.tags;
  if (!tags || typeof tags !== "object") return false;

  if (!Array.isArray(tags)) {
    return (
      (tags as Record<string, unknown>)[CSF_PLUGIN_TAG] === CSF_PLUGIN_TAG_VALUE
    );
  }

  return (tags as LegacySignedTag[]).some(
    (candidate) =>
      candidate &&
      typeof candidate === "object" &&
      candidate.name === CSF_PLUGIN_TAG &&
      candidate.value === CSF_PLUGIN_TAG_VALUE,
  );
}
