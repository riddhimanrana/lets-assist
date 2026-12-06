import {
  classifyWorkerResponse,
  failedWorkerOutcome,
  type ObservedWorker,
  type WorkerObservation,
} from "./worker-outcome";

// A blocked pass may still be recorded, but it can never report a healthy
// heartbeat. Anything unreadable counts as blocked.
function readHeartbeatBlocked(
  worker: ObservedWorker,
  body: unknown,
  summary: WorkerObservation,
): boolean {
  try {
    if (!body || typeof body !== "object" || Array.isArray(body)) return true;
    const value = body as Record<string, unknown>;
    if (value.enabled === false || value.configurationBlocked === true)
      return true;
    if (
      worker === "organization-calendar-sync" ||
      worker === "organization-sheet-sync"
    ) {
      // Each field is optional, but one that is present must say the pass
      // counted its whole queue and left no due organization behind.
      if (
        Object.hasOwn(value, "deferredOrganizations") &&
        (!Number.isInteger(value.deferredOrganizations) ||
          value.deferredOrganizations !== 0)
      )
        return true;
      if (
        Object.hasOwn(value, "discoveryCounted") &&
        value.discoveryCounted !== true
      )
        return true;
      if (
        Object.hasOwn(value, "discoveryIncomplete") &&
        value.discoveryIncomplete !== false
      )
        return true;
    }
    // The hours receipt already validated discovery, cutoff evidence, and recovery.
    return (
      worker === "auto-publish-hours" &&
      summary.code !== "completed" &&
      summary.code !== "empty_queue"
    );
  } catch {
    return true;
  }
}

// Capture only reviewed counters before a route serializes its business payload.
export function workerResponseSummary(worker: ObservedWorker) {
  let summary: WorkerObservation = failedWorkerOutcome("invalid_response");
  let captured = false;
  let blocked = true;
  return {
    capture(body: unknown) {
      summary = classifyWorkerResponse(worker, 200, body);
      blocked = readHeartbeatBlocked(worker, body, summary);
      captured = true;
    },
    outcome: () => summary,
    captured: () => captured,
    heartbeatBlocked: () => blocked,
  };
}
