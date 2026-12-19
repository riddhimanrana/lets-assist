import "server-only";
import { readPositiveInteger } from "@/lib/async/map-with-concurrency";

/** Normal work ceiling. An already-started worker gets only the bounded drain below. */
const RUN_DEADLINE_MS = 45_000;
/**
 * Supabase transport must stop before the platform's 60 second route ceiling.
 * The work deadline stays shorter so an already-started authorization or
 * settlement RPC gets one finite drain window after provider cancellation.
 */
const MAX_TRANSPORT_DEADLINE_MS = 50_000;
const MAX_POST_WORK_DRAIN_MS = 5_000;
/**
 * The smallest provider budget worth starting a pass with.
 *
 * The abort signal is armed here but the send does not happen here: the worker
 * still has to claim a batch and authorize the attempt, which is two database
 * round trips. Starting a pass with a budget smaller than those round trips
 * take means arming a signal that is guaranteed to fire before the send, and
 * `sendEmail` reports that as a pre-send cancellation -- correct, but it still
 * consumed a claim and a lease for no reason. Requiring a real window keeps the
 * attempt queued for the next tick instead.
 *
 * It is a ceiling on the floor, not a fixed floor: a deliberately small
 * configured deadline must still do work rather than turn the route into a
 * no-op, so the requirement never exceeds a quarter of the configured budget.
 */
const MAX_MIN_PROVIDER_WINDOW_MS = 2_000;

function minimumProviderWindowMs(runDeadlineMs: number): number {
  return Math.min(
    MAX_MIN_PROVIDER_WINDOW_MS,
    Math.max(1, Math.floor(runDeadlineMs / 4)),
  );
}

export class RunDeadlineExceeded extends Error {
  constructor() {
    super("csf_communications_run_deadline_exceeded");
    this.name = "RunDeadlineExceeded";
  }
}

function postWorkDrainMs(runDeadlineMs: number): number {
  return Math.min(
    MAX_POST_WORK_DRAIN_MS,
    Math.max(1, Math.floor(runDeadlineMs / 4)),
  );
}

/**
 * Keep Supabase's own per-request signal while adding the route-wide hard stop.
 * `global.fetch` is used by every request from this client, including PostgREST
 * RPCs, so authorization and settlement cannot survive the transport ceiling.
 */
export function createAbortableTransportFetch(
  hardTransportSignal: AbortSignal,
): typeof fetch {
  const nativeFetch = globalThis.fetch;

  return ((input, init) => {
    const requestSignal = input instanceof Request ? input.signal : undefined;
    const signals = [
      hardTransportSignal,
      requestSignal,
      init?.signal ?? undefined,
    ].filter((signal): signal is AbortSignal => signal !== undefined);

    return nativeFetch(input, {
      ...init,
      signal: signals.length === 1 ? signals[0] : AbortSignal.any(signals),
    });
  }) as typeof fetch;
}

/**
 * Bound one already-started operation to the selected wall-clock deadline.
 *
 * A provider request also receives an AbortSignal before this outer race. If a
 * database transport ignores the race, its continuation cannot create a second
 * send; the one-attempt lease and provider idempotency coordinate remain fixed.
 */
export async function beforeDeadline<T>(
  operation: Promise<T>,
  deadlineAt: number,
): Promise<T> {
  const remainingMs = deadlineAt - Date.now();
  if (remainingMs <= 0) throw new RunDeadlineExceeded();

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new RunDeadlineExceeded()),
          remainingMs,
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** One absolute work cutoff and one final cutoff for in-flight settlement. */
export function createDispatchBudget(
  startedAt: number,
  configuredMs: string | undefined,
) {
  const runDeadlineMs = readPositiveInteger(
    configuredMs,
    RUN_DEADLINE_MS,
    RUN_DEADLINE_MS,
  );
  const deadlineAt = startedAt + runDeadlineMs;
  const settlementReserveMs = postWorkDrainMs(runDeadlineMs);
  const transportDeadlineMs = Math.min(
    MAX_TRANSPORT_DEADLINE_MS,
    runDeadlineMs + settlementReserveMs,
  );
  const transportDeadlineAt = startedAt + transportDeadlineMs;
  const hardTransportSignal = AbortSignal.timeout(transportDeadlineMs);
  const minProviderWindowMs = minimumProviderWindowMs(runDeadlineMs);
  return {
    deadlineAt,
    settlementReserveMs,
    transportDeadlineAt,
    hardTransportSignal,
    minProviderWindowMs,
  };
}
