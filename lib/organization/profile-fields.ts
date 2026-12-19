import {
  isReservedOrganizationSlug,
  usernameUnavailableMessage,
} from "./reserved-slugs";
import * as z from "zod";

import {
  ORGANIZATION_USERNAME_MAX_LENGTH,
  organizationUsernameSchema,
  validateOrganizationUsername,
} from "@/lib/organization/username";
import type { Organization } from "@/types";

export const USERNAME_MAX_LENGTH = ORGANIZATION_USERNAME_MAX_LENGTH;
export const NAME_MAX_LENGTH = 64;
export const WEBSITE_MAX_LENGTH = 100;
export const DESCRIPTION_MAX_LENGTH = 650;

export const ORG_TYPE_LABELS: Record<string, string> = {
  nonprofit: "Nonprofit organization",
  school: "Educational institution",
  company: "Company/business",
  government: "Government agency",
  other: "Other",
};

export const ORG_TYPE_OPTIONS = [
  "nonprofit",
  "school",
  "company",
  "government",
  "other",
] as const;
export type OrganizationTypeOption = (typeof ORG_TYPE_OPTIONS)[number];

export function suggestOrganizationUsername(name: string) {
  const base = name
    .normalize("NFKD")
    .replace(/\p{Mark}/gu, "")
    .toLowerCase()
    .replace(/['’]/gu, "")
    .replace(/[^a-z0-9]+/gu, "-")
    .slice(0, USERNAME_MAX_LENGTH)
    .replace(/^-+|-+$/gu, "");
  if (isReservedOrganizationSlug(base)) return base + "-group";
  return organizationUsernameSchema.safeParse(base).success ? base : "";
}

function normalizedWebsite(value: string) {
  const trimmed = value.trim();
  if (!trimmed || /^https?:\/\//iu.test(trimmed)) return trimmed;
  return "https://" + trimmed;
}

export const organizationWebsiteSchema = z
  .string()
  .transform(normalizedWebsite)
  .pipe(
    z
      .string()
      .max(WEBSITE_MAX_LENGTH, "Website must be at most 100 characters"),
  )
  .refine((website) => {
    if (!website) return true;
    if (
      /[\s\\]/u.test(website) ||
      !/^https?:\/\/[^/?#:@]+(?:[/?#:]|$)/iu.test(website)
    )
      return false;
    try {
      const url = new URL(website);
      return (
        /^(https?):$/u.test(url.protocol) &&
        url.hostname.includes(".") &&
        !url.username &&
        !url.password &&
        !url.hostname.startsWith(".") &&
        !url.hostname.endsWith(".") &&
        !url.hostname.includes("..")
      );
    } catch {
      return false;
    }
  }, "Enter a website such as example.org.");

export const orgUpdateSchema = z.object({
  name: z
    .string()
    .min(2, "Name must be at least 2 characters")
    .max(NAME_MAX_LENGTH, `Name cannot exceed ${NAME_MAX_LENGTH} characters`),

  username: organizationUsernameSchema,

  description: z
    .string()
    .max(
      DESCRIPTION_MAX_LENGTH,
      `Description cannot exceed ${DESCRIPTION_MAX_LENGTH} characters`,
    )
    .optional(),

  website: organizationWebsiteSchema.optional(),

  type: z.enum(ORG_TYPE_OPTIONS),

  logoUrl: z.string().optional().nullable(),

  showMembersPublicly: z.boolean().optional(),
});

// Skip availability for an address already owned by the group, including
// historical spellings. Only a well-formed, non-reserved change needs a lookup.
export function organizationAddressCheck(username: string, current?: string) {
  if (username === current) return { kind: "unchanged" } as const;
  if (isReservedOrganizationSlug(username))
    return {
      kind: "invalid",
      message: usernameUnavailableMessage(true),
    } as const;
  const result = validateOrganizationUsername(username);
  return result.ok
    ? ({ kind: "check" } as const)
    : ({ kind: "invalid", message: result.error } as const);
}

export function organizationAddressSchema(current?: string) {
  return z.string().superRefine((value, ctx) => {
    const decision = organizationAddressCheck(value, current);
    if (decision.kind === "invalid")
      ctx.addIssue({ code: "custom", message: decision.message });
  });
}

export const orgCreationSchema = orgUpdateSchema.extend({
  name: z
    .string()
    .trim()
    .min(3, "Use at least 3 characters for the name.")
    .max(NAME_MAX_LENGTH),
  username: organizationAddressSchema(),
  description: z
    .string()
    .trim()
    .min(10, "Describe what your group does in at least 10 characters.")
    .max(DESCRIPTION_MAX_LENGTH),
  website: organizationWebsiteSchema,
  logoUrl: z.string().nullable(),
  showMembersPublicly: z.boolean(),
});
export type OrganizationCreationValues = z.infer<typeof orgCreationSchema>;

export type OrganizationFormValues = z.infer<typeof orgUpdateSchema>;

export type OrganizationWithSettings = Organization & {
  website?: string | null;
  auto_join_domain?: string | null;
  type?: string | null;
  logo_url?: string | null;
  show_members_publicly?: boolean | null;
};
