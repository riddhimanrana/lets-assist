import "server-only";
import { cache } from "react";
import {
  readReportSourcePages,
  chunkReportSourceIds,
  createReportSourceBudget,
  REPORT_SOURCE_MAX_PROJECTS,
  type ReportSourcePage,
} from "@/lib/organization/report/source-pages";
import { safeConsole } from "@/lib/safe-console";

import {
  hasOrganizationPluginRoleAccess,
  toOrganizationPluginAccessRole,
} from "@/lib/plugins/access-role";
import {
  loadAccessibleOrganizationPluginAccess,
  type PluginAccessQueryClient,
} from "@/lib/plugins/organization-plugin-access";
import {
  isPluginHidden,
  loadPluginDisplayPreferences,
} from "@/lib/plugins/plugin-display-preferences";
import { compatibleInstallVersion } from "./install-contract";
import {
  getPlatformPlugin,
  platformPluginKeys,
} from "@/lib/plugins/platform-registry";
import { getAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type {
  OrganizationPluginAccessRole,
  OrganizationPluginDefinition,
  PlatformDashboardCard,
  PlatformDashboardCardStat,
  PlatformFeedItem,
  PlatformPluginSource,
  PlatformPluginSurface,
  PlatformSurfaceContext,
} from "@/types";

const DEFAULT_FEED_LIMIT = 5;
const MAX_FEED_LIMIT = 10;
const MAX_TOTAL_FEED_ITEMS = 10;
const MAX_CARD_STATS = 3;
const PLUGIN_RESOLVE_TIMEOUT_MS = 1500;

const FEED_TITLE_MAX = 120;
const FEED_SUMMARY_MAX = 240;
const FEED_BADGE_MAX = 40;
const CARD_TEXT_MAX = 60;

const FEED_ITEM_KINDS = new Set(["post", "event"]);
const CARD_STATUS_TONES = new Set(["positive", "warning", "neutral"]);

export interface ResolvePlatformFeedItemsOptions {
  limit?: number;
  /** Per-plugin resolver budget; overridable for tests only. */
  timeoutMs?: number;
}

export interface ResolvePlatformDashboardCardsOptions {
  /** Per-plugin resolver budget; overridable for tests only. */
  timeoutMs?: number;
}

type PlatformPluginMembership = {
  organizationId: string;
  organizationName: string;
  organizationSlug: string | null;
  organization: MembershipOrganizationRow | null;
  role: OrganizationPluginAccessRole;
};

type PlatformPluginContribution = {
  plugin: OrganizationPluginDefinition;
  context: PlatformSurfaceContext;
};

/** One installed plugin the viewer is entitled to see on a platform surface. */
type EligiblePlatformPlugin = {
  plugin: OrganizationPluginDefinition;
  membership: PlatformPluginMembership;
  configuration: Record<string, unknown> | null;
};

const PLATFORM_SURFACES: readonly PlatformPluginSurface[] = [
  "platform.home.feed",
  "platform.dashboard.card",
];

/**
 * Declaring a surface is not enough — a plugin that never implements the
 * resolver contributes nothing, so it is neither resolved nor offered as
 * something the viewer can switch off.
 */
const SURFACE_IMPLEMENTATIONS: Record<
  PlatformPluginSurface,
  (plugin: OrganizationPluginDefinition) => boolean
> = {
  "platform.home.feed": (plugin) =>
    typeof plugin.resolvePlatformFeedItems === "function",
  "platform.dashboard.card": (plugin) =>
    typeof plugin.resolvePlatformDashboardCard === "function",
};

type MembershipOrganizationRow = {
  id: string;
  name: string | null;
  username: string | null;
  logo_url?: string | null;
};

type MembershipRow = {
  organization_id: string;
  role: string | null;
  organization: MembershipOrganizationRow | MembershipOrganizationRow[] | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function loadActiveMemberships(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  includeLogo: boolean,
): Promise<PlatformPluginMembership[]> {
  const data = await readReportSourcePages<MembershipRow & { id: string }>(
    (after, limit) => {
      const query = supabase
        .from("organization_members")
        .select(
          includeLogo
            ? "id,organization_id,role,organization:organizations(id,name,username,logo_url)"
            : "id,organization_id,role,organization:organizations(id,name,username)",
          after ? undefined : { count: "exact" },
        )
        .eq("user_id", userId)
        .eq("status", "active");
      if (after) query.gt("id", after);
      return query
        .order("id", { ascending: true })
        .limit(limit) as unknown as PromiseLike<
        ReportSourcePage<MembershipRow & { id: string }>
      >;
    },
    createReportSourceBudget(REPORT_SOURCE_MAX_PROJECTS),
  );

  const memberships: PlatformPluginMembership[] = [];
  for (const row of data) {
    const role = toOrganizationPluginAccessRole(row.role);
    if (!role || !row.organization_id) continue;
    const organization = Array.isArray(row.organization)
      ? row.organization[0]
      : row.organization;
    if (organization && organization.id !== row.organization_id) continue;
    memberships.push({
      organization: organization ?? null,
      organizationId: row.organization_id,
      organizationName: organization?.name ?? "Organization",
      organizationSlug: organization?.username ?? null,
      role,
    });
  }
  return memberships;
}

// Membership, install compatibility and preferences are shared. A link to
// the organization is independent of its feed implementation and role.
function servesSurface(
  { plugin, membership }: EligiblePlatformPlugin,
  surface: PlatformPluginSurface,
) {
  const access = plugin.manifest.platformSurfaces?.[surface];
  return Boolean(
    access &&
    hasOrganizationPluginRoleAccess(membership.role, access) &&
    SURFACE_IMPLEMENTATIONS[surface](plugin),
  );
}

async function loadPlatformInstalls(input: {
  supabase: Awaited<ReturnType<typeof createClient>>;
  userId: string;
  includeLogo: boolean;
}): Promise<EligiblePlatformPlugin[]> {
  const { supabase } = input;
  const memberships = await loadActiveMemberships(
    supabase,
    input.userId,
    input.includeLogo,
  );
  if (memberships.length === 0) return [];

  // The consolidated access read model needs entitlement rows, which RLS
  // hides from plain members; follow resolveOrganizationPluginExperiences and
  // read it with the admin client (memberships above stay viewer-scoped).
  const accessClient: PluginAccessQueryClient = getAdminClient();
  const installRows = [];
  for (const organizationIds of chunkReportSourceIds(
    memberships.map((m) => m.organizationId),
  )) {
    installRows.push(
      ...(await loadAccessibleOrganizationPluginAccess({
        supabase: accessClient,
        organizationIds,
        failureMode: "throw",
      })),
    );
  }

  const membershipByOrganization = new Map(
    memberships.map((membership) => [membership.organizationId, membership]),
  );

  const eligible: EligiblePlatformPlugin[] = [];
  for (const install of installRows) {
    const membership = membershipByOrganization.get(install.organization_id);
    if (!membership) continue;

    const plugin = getPlatformPlugin(install.plugin_key);
    if (!plugin || !compatibleInstallVersion(install)) continue;

    eligible.push({
      plugin,
      membership,
      configuration: isRecord(install.configuration)
        ? install.configuration
        : null,
    });
  }
  return eligible;
}

// The feed and chapter shortcuts render in separate Suspense boundaries.
// React only shares this promise within the current server render. Never
// persist a viewer's access decision or preferences across requests.
const visiblePlugins = cache(
  async (userId: string, surface: PlatformPluginSurface) => {
    const supabase = await createClient();
    const preferences = await loadPluginDisplayPreferences(supabase, userId);
    if (
      !preferences.showPluginContent ||
      platformPluginKeys().every((key) => isPluginHidden(preferences, key))
    )
      return [];
    const eligible = await loadPlatformInstalls({
      supabase,
      userId,
      includeLogo: surface === "platform.home.feed",
    }).catch(() => {
      safeConsole.warn(
        "[platform-surfaces] Could not check active memberships and plugin access.",
      );
      return [];
    });
    return eligible.filter(
      ({ plugin }) => !isPluginHidden(preferences, plugin.manifest.key),
    );
  },
);

export async function homeOrganizationLinks(userId: string, pluginKey: string) {
  if (!userId) return [];
  const entries = await visiblePlugins(userId, "platform.home.feed");
  return entries.flatMap(({ plugin, membership }) =>
    plugin.manifest.key === pluginKey &&
    plugin.manifest.organizationExperience &&
    hasOrganizationPluginRoleAccess(
      membership.role,
      plugin.manifest.minimumRole ?? "member",
    ) &&
    membership.organization
      ? [membership.organization]
      : [],
  );
}

async function loadPlatformSurfaceContributions(input: {
  userId: string;
  surface: PlatformPluginSurface;
  limit: number;
}): Promise<PlatformPluginContribution[]> {
  const eligible = await visiblePlugins(input.userId, input.surface);
  return eligible
    .filter((entry) => servesSurface(entry, input.surface))
    .map(({ plugin, membership, configuration }) => ({
      plugin,
      context: {
        organizationId: membership.organizationId,
        organizationName: membership.organizationName,
        organizationSlug: membership.organizationSlug,
        userId: input.userId,
        viewerRole: membership.role,
        pluginConfiguration: configuration,
        limit: input.limit,
      },
    }));
}

/**
 * The plugins whose platform content the viewer can turn on and off. Used by
 * the account setting; deliberately ignores the stored preference so a hidden
 * plugin still has a row to switch back on.
 */
export async function listPlatformPluginSources(
  userId: string,
): Promise<PlatformPluginSource[]> {
  if (!userId) return [];

  const supabase = await createClient();
  const eligible = await loadPlatformInstalls({
    supabase,
    userId,
    includeLogo: false,
  });

  const sources = new Map<
    string,
    PlatformPluginSource & { orgs: Set<string> }
  >();
  for (const entry of eligible) {
    const surfaces = PLATFORM_SURFACES.filter((surface) =>
      servesSurface(entry, surface),
    );
    if (!surfaces.length) continue;
    const { plugin, membership } = entry;
    const key = plugin.manifest.key;
    const existing = sources.get(key);
    if (existing) {
      existing.orgs.add(membership.organizationName);
      existing.surfaces = [...new Set([...existing.surfaces, ...surfaces])];
      continue;
    }
    sources.set(key, {
      pluginKey: key,
      name: plugin.manifest.name,
      description: plugin.manifest.description?.trim() || null,
      surfaces,
      organizationNames: [],
      orgs: new Set([membership.organizationName]),
    });
  }

  return [...sources.values()]
    .map(({ orgs, ...source }) => ({
      ...source,
      organizationNames: [...orgs].sort((a, b) => a.localeCompare(b)),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Resolver timed out after ${timeoutMs}ms`)),
        timeoutMs,
      );
      // Keep a hung resolver from pinning the process alive.
      timer.unref?.();
    }),
  ]);
}

function sanitizeText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

function sanitizeHref(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  // App-relative only; "//host" is protocol-relative and escapes the app.
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  return trimmed;
}

function sanitizeIsoTimestamp(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || !Number.isFinite(Date.parse(trimmed))) return null;
  return trimmed;
}

/**
 * Rebuilds the DTO with exactly the contract keys so plugin-provided extras
 * (including accidental PII) never reach the platform renderer.
 */
function sanitizeFeedItem(
  value: unknown,
  sourceHref: string | null,
): PlatformFeedItem | null {
  if (!isRecord(value)) return null;

  const id = sanitizeText(value.id, 128);
  const kind = typeof value.kind === "string" ? value.kind : null;
  const title = sanitizeText(value.title, FEED_TITLE_MAX);
  const href = sanitizeHref(value.href);
  const publishedAt = sanitizeIsoTimestamp(value.publishedAt);
  const badgeLabel = sanitizeText(value.badgeLabel, FEED_BADGE_MAX);
  if (!id || !kind || !FEED_ITEM_KINDS.has(kind)) return null;
  if (!title || !href || !publishedAt || !badgeLabel) return null;

  return {
    id,
    kind: kind as PlatformFeedItem["kind"],
    title,
    summary: sanitizeText(value.summary, FEED_SUMMARY_MAX),
    href,
    publishedAt,
    pinned: value.pinned === true,
    badgeLabel,
    sourceHref,
  };
}

/**
 * The host feed's "View all" target. Built from the viewer's membership row so
 * a plugin can never point the platform's organization link somewhere else.
 */
function organizationHref(context: PlatformSurfaceContext): string | null {
  const slug = context.organizationSlug?.trim();
  return slug ? sanitizeHref(`/organization/${slug}`) : null;
}

function sanitizeCardStat(value: unknown): PlatformDashboardCardStat | null {
  if (!isRecord(value)) return null;
  const label = sanitizeText(value.label, CARD_TEXT_MAX);
  const statValue = sanitizeText(value.value, CARD_TEXT_MAX);
  if (!label || !statValue) return null;
  const hint = sanitizeText(value.hint, CARD_TEXT_MAX);
  return { label, value: statValue, ...(hint ? { hint } : {}) };
}

function sanitizeCardStatus(value: unknown): PlatformDashboardCard["status"] {
  if (!isRecord(value)) return null;
  const label = sanitizeText(value.label, CARD_TEXT_MAX);
  const tone = typeof value.tone === "string" ? value.tone : null;
  if (!label || !tone || !CARD_STATUS_TONES.has(tone)) return null;
  return { label, tone: tone as "positive" | "warning" | "neutral" };
}

function sanitizeDashboardCard(value: unknown): PlatformDashboardCard | null {
  if (!isRecord(value)) return null;
  const title = sanitizeText(value.title, FEED_TITLE_MAX);
  const href = sanitizeHref(value.href);
  if (!title || !href) return null;

  const stats = (Array.isArray(value.stats) ? value.stats : [])
    .map(sanitizeCardStat)
    .filter((stat): stat is PlatformDashboardCardStat => stat !== null)
    .slice(0, MAX_CARD_STATS);

  return { title, href, stats, status: sanitizeCardStatus(value.status) };
}

function compareFeedItems(left: PlatformFeedItem, right: PlatformFeedItem) {
  if (left.pinned !== right.pinned) return left.pinned ? -1 : 1;
  return Date.parse(right.publishedAt) - Date.parse(left.publishedAt);
}

function warnResolverFailure(
  surface: PlatformPluginSurface,
  contribution: PlatformPluginContribution,
  reason: unknown,
) {
  safeConsole.warn(
    "Application diagnostic from lib/plugins/resolve-platform-surfaces",
    `[platform-surfaces] ${contribution.plugin.manifest.key} failed to resolve ${surface} for organization ${contribution.context.organizationId}:`,
    reason,
  );
}

export async function resolvePlatformFeedItems(
  userId: string,
  options: ResolvePlatformFeedItemsOptions = {},
): Promise<PlatformFeedItem[]> {
  if (!userId) return [];

  const limit = Math.min(
    Math.max(Math.trunc(options.limit ?? DEFAULT_FEED_LIMIT), 1),
    MAX_FEED_LIMIT,
  );
  const timeoutMs = options.timeoutMs ?? PLUGIN_RESOLVE_TIMEOUT_MS;
  const contributions = (
    await loadPlatformSurfaceContributions({
      userId,
      surface: "platform.home.feed",
      limit,
    })
  ).filter((contribution) => contribution.plugin.resolvePlatformFeedItems);

  const settled = await Promise.allSettled(
    contributions.map((contribution) =>
      withTimeout(
        Promise.resolve().then(() =>
          contribution.plugin.resolvePlatformFeedItems!(contribution.context),
        ),
        timeoutMs,
      ),
    ),
  );

  const items: PlatformFeedItem[] = [];
  settled.forEach((result, index) => {
    if (result.status === "rejected") {
      warnResolverFailure(
        "platform.home.feed",
        contributions[index],
        result.reason,
      );
      return;
    }
    const sourceHref = organizationHref(contributions[index].context);
    const sanitized = (Array.isArray(result.value) ? result.value : [])
      .map((item) => sanitizeFeedItem(item, sourceHref))
      .filter((item): item is PlatformFeedItem => item !== null)
      .slice(0, limit);
    items.push(...sanitized);
  });

  return items.sort(compareFeedItems).slice(0, MAX_TOTAL_FEED_ITEMS);
}

export async function resolvePlatformDashboardCards(
  userId: string,
  options: ResolvePlatformDashboardCardsOptions = {},
): Promise<PlatformDashboardCard[]> {
  if (!userId) return [];

  const timeoutMs = options.timeoutMs ?? PLUGIN_RESOLVE_TIMEOUT_MS;
  const contributions = (
    await loadPlatformSurfaceContributions({
      userId,
      surface: "platform.dashboard.card",
      limit: 1,
    })
  ).filter((contribution) => contribution.plugin.resolvePlatformDashboardCard);

  const settled = await Promise.allSettled(
    contributions.map((contribution) =>
      withTimeout(
        Promise.resolve().then(() =>
          contribution.plugin.resolvePlatformDashboardCard!(
            contribution.context,
          ),
        ),
        timeoutMs,
      ),
    ),
  );

  const cards: PlatformDashboardCard[] = [];
  settled.forEach((result, index) => {
    if (result.status === "rejected") {
      warnResolverFailure(
        "platform.dashboard.card",
        contributions[index],
        result.reason,
      );
      return;
    }
    const card = sanitizeDashboardCard(result.value);
    if (card) cards.push(card);
  });

  return cards;
}
