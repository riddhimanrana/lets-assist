import type {
  OrganizationPluginAccessRole,
  OrganizationPluginSurfaceAccessLevel,
  OrganizationPluginSurfaceRenderTargetContext,
  OrganizationPluginTargetingConfig,
} from "@/types";

const ROLE_ORDER: Record<OrganizationPluginAccessRole, number> = {
  member: 1,
  staff: 2,
  admin: 3,
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isNonEmptyArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0;
}

function normalizeOptionalString(
  value: string | null | undefined,
): string | null {
  const normalized = value?.trim();
  return normalized && normalized.length > 0 ? normalized : null;
}

export function normalizeTargeting(
  value: unknown,
): OrganizationPluginTargetingConfig | undefined {
  if (!isRecord(value)) return undefined;

  const modeRaw =
    typeof value.mode === "string" ? value.mode.toLowerCase() : undefined;
  const mode =
    modeRaw === "any" ? "any" : modeRaw === "all" ? "all" : undefined;

  const targeting: OrganizationPluginTargetingConfig = {
    ...(mode ? { mode } : {}),
    ...(isNonEmptyArray(value.anonymousSignupIds)
      ? { anonymousSignupIds: value.anonymousSignupIds }
      : {}),
    ...(isNonEmptyArray(value.userProfileIds)
      ? { userProfileIds: value.userProfileIds }
      : {}),
    ...(isNonEmptyArray(value.userIds) ? { userIds: value.userIds } : {}),
    ...(isNonEmptyArray(value.projectIds)
      ? { projectIds: value.projectIds }
      : {}),
    ...(isNonEmptyArray(value.anonymousEmails)
      ? { anonymousEmails: value.anonymousEmails }
      : {}),
  };

  return Object.keys(targeting).length > 0 ? targeting : undefined;
}

export function hasSurfaceAccess(
  minimumAccess: OrganizationPluginSurfaceAccessLevel,
  currentRole: OrganizationPluginAccessRole | null | undefined,
): boolean {
  if (minimumAccess === "public") {
    return true;
  }

  if (!currentRole) {
    return false;
  }

  return ROLE_ORDER[currentRole] >= ROLE_ORDER[minimumAccess];
}

export function matchesPluginTargeting(
  targeting: OrganizationPluginTargetingConfig | undefined,
  context: OrganizationPluginSurfaceRenderTargetContext | undefined,
): boolean {
  if (!targeting) {
    return true;
  }

  const checks: boolean[] = [];

  if (isNonEmptyArray(targeting.anonymousSignupIds)) {
    const candidate = normalizeOptionalString(context?.anonymousSignupId);
    checks.push(
      Boolean(candidate && targeting.anonymousSignupIds.includes(candidate)),
    );
  }

  if (isNonEmptyArray(targeting.userProfileIds)) {
    const candidate = normalizeOptionalString(context?.userProfileId);
    checks.push(
      Boolean(candidate && targeting.userProfileIds.includes(candidate)),
    );
  }

  if (isNonEmptyArray(targeting.userIds)) {
    const candidate = normalizeOptionalString(context?.userId);
    checks.push(Boolean(candidate && targeting.userIds.includes(candidate)));
  }

  if (isNonEmptyArray(targeting.projectIds)) {
    const candidate = normalizeOptionalString(context?.projectId);
    checks.push(Boolean(candidate && targeting.projectIds.includes(candidate)));
  }

  if (isNonEmptyArray(targeting.anonymousEmails)) {
    const candidate = normalizeOptionalString(
      context?.anonymousEmail,
    )?.toLowerCase();
    checks.push(
      Boolean(
        candidate &&
        targeting.anonymousEmails.some(
          (email) => email.toLowerCase() === candidate,
        ),
      ),
    );
  }

  if (checks.length === 0) {
    return true;
  }

  const mode = targeting.mode ?? "all";
  return mode === "any" ? checks.some(Boolean) : checks.every(Boolean);
}
