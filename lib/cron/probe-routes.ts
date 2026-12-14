// This inventory is shared by the application guard and the isolated HTTP
// harness. The contract suite compares it to the actual route exports.
const both = ["GET", "POST"] as const;
const get = ["GET"] as const;
export const CRON_PROBE_METHODS = {
  "auto-publish-hours": both,
  "project-cancellations": both,
  "organization-calendar-sync": both,
  "organization-sheet-sync": both,
  "data-exports": both,
  "csf-communications-dispatch": both,
  "csf-class-workbook-refresh": both,
  "csf-import-commit": both,
  "csf-scheduled-post-publisher": both,
  "project-feedback-followups": both,
  "paper-signup-notifications": both,
  "csf-publication-notifications": both,
  "public-image-cleanup": both,
  "organization-outreach": both,
  "generate-recurring-projects": both,
  "ai-moderation": get,
  "anonymous-cleanup": get,
  "csf-proof-cleanup": get,
  "paper-scan-cleanup": get,
  "waiver-cleanup": get,
} as const;

export type CronProbeRouteId = keyof typeof CRON_PROBE_METHODS;
export const CRON_PROBE_ROUTE_IDS = Object.keys(
  CRON_PROBE_METHODS,
) as CronProbeRouteId[];
