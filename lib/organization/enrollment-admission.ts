import "server-only";

export const ENROLLMENT_PAUSED_MESSAGE =
  "Organization membership changes are temporarily paused. Please try again shortly.";

export function getOrganizationEnrollmentMode(): "open" | "paused" {
  const mode = process.env.ORGANIZATION_ENROLLMENT_MODE;
  // Existing deployments have no release override. An unrecognized override
  // must never open a staged deployment.
  return mode === undefined || mode === "open" ? "open" : "paused";
}

export function isOrganizationEnrollmentPaused() {
  return getOrganizationEnrollmentMode() === "paused";
}
