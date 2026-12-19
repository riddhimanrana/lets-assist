export type LedgerError = { message: string; code: string | null };

/**
 * THE CLOSED QUARANTINE VOCABULARY. ONE LIST, TWO LAYERS.
 *
 * Every code this route may pass as `p_reason_code`. It is exported because the
 * SQL side enforces the SAME list twice -- in
 * `csf_comm_webhook_quarantine_reason_check` and in the quarantine RPC's own
 * argument validation -- and a route mock cannot see either. Route tests proved
 * the route emitted `cross_tenant_evidence`; nothing proved the table would
 * accept it, and it would not have: the CHECK still admitted an older vocabulary
 * (`cross_tenant_provider_message`, `contradictory_routing_tags`,
 * `permanent_application_conflict`). A real permanent conflict would have reached
 * `quarantineAndAcknowledge()`, violated the CHECK, and returned 503 -- so Resend
 * would retry forever the exact class of fault the quarantine exists to make
 * durable.
 *
 * `quarantine-reason-contract.test.ts` reads the migration and holds these three
 * lists identical. Adding a code here without adding it there fails that test.
 */
export const CSF_ROUTE_QUARANTINE_REASON_CODES = [
  "unroutable_tenant",
  "malformed_event_shape",
  "unsupported_event_shape",
  "immutable_replay_conflict",
  "contradictory_routing_evidence",
  "cross_tenant_evidence",
  "unknown_tenant_coordinate",
] as const;

export type CsfQuarantineReasonCode =
  (typeof CSF_ROUTE_QUARANTINE_REASON_CODES)[number];

/**
 * The one code the DATABASE authors and the route may never send.
 *
 * The RPC writes it when the same envelope and reason arrive carrying a different
 * raw-body digest. It is in the table's CHECK but deliberately absent from the
 * route's list, and the RPC rejects it as caller input -- that asymmetry is what
 * keeps the conflict record something only the serialized compare-then-act path
 * can produce.
 */
export const CSF_RPC_AUTHORED_QUARANTINE_REASON_CODES = [
  "conflicting_quarantine_evidence",
] as const;

const ROUTE_QUARANTINE_REASON_SET: ReadonlySet<string> = new Set(
  CSF_ROUTE_QUARANTINE_REASON_CODES,
);

/** Whether a code may be handed to the quarantine RPC at all. */
export function isQuarantineReasonCode(
  code: string,
): code is CsfQuarantineReasonCode {
  return ROUTE_QUARANTINE_REASON_SET.has(code);
}

/**
 * The ledger diagnostics that mean "no retry can ever fix this", each with the
 * code it quarantines under and the sentence that travels with it.
 *
 * ONE TABLE, BECAUSE THREE PARALLEL ONES COULD DISAGREE. Permanence, the reason
 * code, and the authored detail used to live in three separate lists that had to
 * be kept in lockstep by hand. Nothing enforced it, and the failure mode was
 * specific: a marker present in the permanence list but absent from the code list
 * would classify as permanent, derive `unclassified_ledger_failure`, and try to
 * quarantine a code no CHECK admits. Deriving all three from one row makes
 * "permanent" and "has a quarantine code" the same fact.
 *
 * NEITHER HALF IS SUFFICIENT ALONE, SO BOTH ARE REQUIRED.
 *
 * The SQLSTATE alone is far too broad. `23505` is generic unique_violation: the
 * ledger raises it for the immutable replay conflict, but PostgreSQL also raises
 * it for an ordinary concurrent-insert race a retry WOULD resolve. `23503` is
 * every foreign-key violation in the schema.
 *
 * The message alone is no better, and that was the live defect. `error.message`
 * is whatever the client hands us, and the layers between this route and the
 * ledger are numerous: a PostgREST envelope, a connection pooler, a proxy, a
 * resource-exhaustion notice, a driver-authored string. Any of them can carry a
 * sentence containing "belongs to another organization" -- for instance by
 * echoing a failed request body, or by wrapping the ledger's own text in a
 * transport error that is emphatically retryable. Matching the substring alone
 * meant such a failure was acknowledged 200 and filed as permanently
 * quarantined, and the event was never retried.
 *
 * Requiring BOTH an exact authored SQLSTATE and the marker makes a false
 * positive require a transport that reproduces the ledger's sentence AND
 * surfaces the ledger's exact five-character code. A missing or malformed code,
 * a different code with the same message, or the right code without the marker
 * all stay retryable -- which is the recoverable direction.
 *
 * Every `detail` is authored here. None is derived from the database's own
 * message -- a ledger diagnostic interpolates the coordinate it was given, and a
 * constraint violation's `details`/`hint` routinely carries the offending ROW,
 * which for these tables means a recipient address.
 */
const PERMANENT_LEDGER_FAULTS: ReadonlyArray<{
  readonly sqlstate: string;
  readonly marker: string;
  readonly code: CsfQuarantineReasonCode;
  readonly detail: string;
}> = [
  {
    // unique_violation, raised by the provider-event envelope uniqueness guard.
    sqlstate: "23505",
    marker: "was already recorded with different immutable evidence",
    code: "immutable_replay_conflict",
    detail: "envelope already recorded with different immutable evidence",
  },
  {
    // check_violation, raised by the resolver's contradictory-binding guard.
    sqlstate: "23514",
    marker: "refusing to bind contradictory evidence",
    code: "contradictory_routing_evidence",
    detail:
      "signed routing tags name a dispatch attempt and a provider message belonging to different deliveries",
  },
  {
    // foreign_key_violation: the coordinate resolves, but not in this tenant.
    sqlstate: "23503",
    marker: "belongs to another organization",
    code: "cross_tenant_evidence",
    detail: "signed routing coordinate belongs to another organization",
  },
  {
    // foreign_key_violation: the coordinate does not resolve here at all.
    sqlstate: "23503",
    marker: "does not exist in this organization",
    code: "unknown_tenant_coordinate",
    detail: "signed routing coordinate does not exist in this organization",
  },
  {
    // foreign_key_violation, raised by the resolver when the campaign the
    // evidence resolves to was purged. Distinct sentence from the row above --
    // "no longer exists" is not a substring of "does not exist" -- so it matched
    // nothing and a permanently unresolvable event was retried forever.
    sqlstate: "23503",
    marker: "no longer exists in this organization",
    code: "unknown_tenant_coordinate",
    detail: "the campaign this signed evidence resolves to no longer exists",
  },
  {
    // foreign_key_violation: the attempt resolves, but its audience snapshot
    // belongs to a different campaign than the campaign tag names. A broken
    // ownership chain is not something a redelivery repairs.
    sqlstate: "23503",
    marker: "does not belong to the tagged campaign",
    code: "contradictory_routing_evidence",
    detail:
      "the audience snapshot behind the signed routing tag belongs to a different campaign",
  },
  {
    // check_violation: the evidence row is already past the states the resolver
    // accepts. Immutable history, so a retry cannot move it.
    sqlstate: "23514",
    marker: "CSF webhook evidence can be resolved",
    code: "immutable_replay_conflict",
    detail: "this signed evidence was already resolved",
  },
  // THE INPUT-SHAPE FAULTS.
  //
  // Each of these is the ledger refusing a value it cannot store. The request
  // body is fixed -- Resend redelivers the identical bytes -- so every retry
  // fails identically, forever, and nothing durable is ever written. They are
  // the same failure mode as the routing faults above and belong in the same
  // table; they were simply never enumerated, because the route bounds the event
  // type itself and it was assumed the rest could not be out of range.
  //
  // They quarantine as `malformed_event_shape`: the signed event cannot be
  // recorded in the form it arrived in, which is exactly what that code means.
  {
    sqlstate: "22004",
    marker: "A CSF provider event requires an organization",
    code: "malformed_event_shape",
    detail: "the ledger was asked to record an event with no organization",
  },
  {
    sqlstate: "22023",
    marker: "requires the verified webhook envelope id",
    code: "malformed_event_shape",
    detail: "the webhook envelope id is not a value the ledger can store",
  },
  {
    sqlstate: "22023",
    marker: "requires an event type of at most",
    code: "malformed_event_shape",
    detail: "the event type exceeds the length the ledger can store",
  },
  {
    sqlstate: "22023",
    marker: "provider message identity is at most",
    code: "malformed_event_shape",
    detail:
      "the provider message identity exceeds the length the ledger can store",
  },
  {
    sqlstate: "22023",
    marker: "requires the SHA-256 of the exact verified raw request body",
    code: "malformed_event_shape",
    detail: "the raw body digest is not a value the ledger can store",
  },
  {
    sqlstate: "22023",
    marker: "Only the svix webhook signature scheme is supported",
    code: "malformed_event_shape",
    detail: "the signature scheme recorded with this event is not supported",
  },
  {
    sqlstate: "22023",
    marker: "metadata may hold only allowlisted",
    code: "malformed_event_shape",
    detail: "the derived event metadata is outside the ledger's allowlist",
  },
  {
    sqlstate: "23514",
    marker: "the database does not verify signatures",
    code: "malformed_event_shape",
    detail: "the ledger was asked to record evidence the route did not verify",
  },
  {
    sqlstate: "23514",
    marker: "is only resolved after the application verifies the signature",
    code: "malformed_event_shape",
    detail: "the ledger was asked to resolve evidence the route did not verify",
  },
];

/**
 * The ledger diagnostics reachable from the record path that a redelivery CAN
 * fix, and must therefore stay 503.
 *
 * This list is the other half of the contract, and it exists so that
 * "unclassified" stops being an accident. Every fault the record RPC and its
 * resolver can raise is now either in the permanent table above -- durable
 * quarantine, acknowledged 200 -- or named here as a deliberate retry. Anything
 * that is in neither is a gap, and `quarantine-reason-contract.test.ts` reads
 * both function bodies out of the migration and fails on one.
 *
 * All four are lost races: the row moved between the unlocked coordinate
 * discovery and the campaign lock, or a concurrent writer removed it. The next
 * delivery attempt re-discovers the current state, which is precisely what a
 * retry is for.
 */
export const CSF_RETRYABLE_LEDGER_FAULT_MARKERS = [
  "A concurrent writer removed CSF provider webhook evidence mid-transaction",
  "moved campaign between discovery and the campaign lock",
  "was re-bound between coordinate discovery and the campaign lock",
] as const;

/**
 * The code a permanent fault quarantines under, or null when it is not permanent.
 *
 * Null is the only honest answer for an unrecognized failure, and it is what keeps
 * `unclassified_ledger_failure` out of the durable vocabulary entirely -- see
 * `ledgerReasonCode()`.
 *
 * The SQLSTATE goes through `boundedSqlState()` first, so a code of the wrong
 * shape is null here and matches nothing rather than being compared raw.
 */
export function permanentQuarantineFault(
  error: LedgerError,
): (typeof PERMANENT_LEDGER_FAULTS)[number] | null {
  const sqlstate = boundedSqlState(error.code);
  if (sqlstate === null) return null;

  const message = error.message ?? "";
  return (
    PERMANENT_LEDGER_FAULTS.find(
      (fault) => fault.sqlstate === sqlstate && message.includes(fault.marker),
    ) ?? null
  );
}

/** SQLSTATE is exactly five uppercase alphanumerics. Anything else is not one. */
const SQLSTATE_PATTERN = /^[0-9A-Z]{5}$/;

/**
 * A validated SQLSTATE, or null.
 *
 * PostgREST normally surfaces the real five-character class, but `error.code` is
 * typed loosely and a proxy, a mock, or a future client version can put an
 * arbitrary string there. Logging it unchecked would be one more channel for
 * unbounded text, so the shape is proved before the value is used.
 */
export function boundedSqlState(
  code: string | null | undefined,
): string | null {
  return typeof code === "string" && SQLSTATE_PATTERN.test(code) ? code : null;
}

/**
 * Map a ledger failure to one of this module's own reason codes.
 *
 * RAW DATABASE TEXT IS NOT A LOG FIELD. The previous version logged
 * `reason: error.message` on the strength of a comment claiming those sentences
 * are authored in this repository and carry no PII. Both halves are wrong in
 * practice: several ledger diagnostics interpolate a value they were given --
 * a provider message identity, a campaign status, a state name -- and the client
 * can surface a PostgREST envelope, a connection error, or a driver message that
 * this repository never wrote at all. A `details`/`hint` pair on a constraint
 * violation routinely carries the offending ROW, which for these tables means a
 * recipient address.
 *
 * So the message is read here, once, to pick a slug from a closed list, and the
 * slug is what travels. Nothing unrecognized becomes text.
 *
 * `unclassified_ledger_failure` IS NOT A QUARANTINE REASON. It is what this
 * function answers for a failure no marker matched -- a storage outage, schema
 * drift, a PostgREST envelope, a driver message. Those are retryable by
 * definition, so the code exists only as a bounded LOG value and is deliberately
 * absent from `CSF_ROUTE_QUARANTINE_REASON_CODES` and from the table CHECK.
 * Admitting it to the durable vocabulary would have meant inventing a triage
 * bucket whose whole content is "we do not know", and pretending an unclassified
 * fault was a decided one. It stays fail-closed instead: nothing unclassified can
 * be quarantined, because nothing unclassified is ever permanent.
 */
export function ledgerReasonCode(error: LedgerError): string {
  return permanentQuarantineFault(error)?.code ?? "unclassified_ledger_failure";
}

/**
 * Classify a thrown value without reading any text off it.
 *
 * `error.name` is a string an arbitrary throw site controls, so it is not a safe
 * log field either. Constructor identity is.
 */
export function thrownFaultKind(error: unknown): string {
  if (error instanceof TypeError) return "type_error";
  if (error instanceof RangeError) return "range_error";
  if (error instanceof SyntaxError) return "syntax_error";
  if (error instanceof Error) return "error";
  return "non_error";
}

/**
 * Classify a ledger failure as permanent or retryable.
 *
 * GETTING THIS WRONG COSTS REAL EVIDENCE, IN BOTH DIRECTIONS. Calling a transient
 * fault permanent quarantines an event that would have applied on the next attempt;
 * calling a permanent conflict retryable leaves Resend re-delivering it forever
 * while nothing is ever written. Anything unclassified is treated as retryable,
 * because a retry is recoverable and a wrongly-quarantined event is not.
 *
 * Read from the same rows as `ledgerReasonCode()`, so "permanent" and "has a
 * quarantine code the SQL contract admits" cannot come apart.
 */
export function ledgerFailureClass(
  error: LedgerError,
): "permanent" | "retryable" {
  return permanentQuarantineFault(error) ? "permanent" : "retryable";
}

/**
 * The sanitized detail that belongs with a derived reason code.
 *
 * QUARANTINING THE WRONG REASON IS QUARANTINING A LIE. The permanent-failure path
 * derived a real reason code and then filed every case as
 * `immutable_replay_conflict` with a replay sentence, so a cross-tenant routing
 * tag and an unknown organization coordinate -- both of which are security
 * evidence, not a duplicate webhook -- landed on the worklist wearing a benign
 * label an operator would reasonably close as a harmless retry.
 */
export function ledgerQuarantineDetail(reasonCode: string): string | null {
  return (
    PERMANENT_LEDGER_FAULTS.find((fault) => fault.code === reasonCode)
      ?.detail ?? null
  );
}
