import "server-only";

import type { Metadata } from "next";

import { getPublicProfileByUsername } from "@/lib/profile/public";

import type { ProjectStatus } from "@/types";

export interface ProfileProject {
  id: string;
  title: string;
  location: string;
  description: string;
  status: ProjectStatus;
  created_at: string;
  attendedMonth?: string;
  minutes?: number;
}

export interface Organization {
  id: string;
  name: string;
  username: string;
  type: string;
  verified: boolean;
  logo_url: string | null;
  description: string | null;
  show_members_publicly?: boolean | null;
  public_member_count?: number | null;
}

export interface OrganizationMembership {
  role: "admin" | "staff" | "member";
  organization: Organization;
  /** `null` when the organization keeps its member list private. */
  memberCount: number | null;
}

export async function buildProfileMetadata(
  username: string,
): Promise<Metadata> {
  const { data: profile } = await getPublicProfileByUsername(username);
  if (profile?.profile_visibility !== "public") {
    return {
      title: "Volunteer profile",
      description: "Profile on Let's Assist.",
      robots: { index: false, follow: false },
    };
  }
  const baseUrl = new URL(
    process.env.NEXT_PUBLIC_SITE_URL ??
      (process.env.VERCEL_URL
        ? `https://${process.env.VERCEL_URL}`
        : "http://localhost:3000"),
  );
  const profileUrl = new URL(
    `/profile/${encodeURIComponent(username)}`,
    baseUrl,
  );
  const ogImageUrl = new URL(
    `/profile/${encodeURIComponent(username)}/opengraph-image`,
    baseUrl,
  );
  const displayName = profile.full_name || username;
  const description = `Volunteer profile for ${displayName} on Let's Assist.`;
  const title = `${displayName} (@${username})`;
  return {
    title,
    description,
    metadataBase: baseUrl,
    alternates: { canonical: profileUrl },
    openGraph: {
      title,
      description,
      type: "profile",
      url: profileUrl,
      siteName: "Let's Assist",
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: `${displayName} — Let's Assist`,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [ogImageUrl],
    },
  };
}
