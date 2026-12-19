import type { Metadata } from "next";

import { HERO_HEADLINE_TEXT } from "./homepage-headline";

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://lets-assist.com";

const title = `Let's Assist: ${HERO_HEADLINE_TEXT}`;

const description =
  "Find volunteer shifts and track your service. Organize signups, collect waivers, take attendance by QR code or on paper, and issue service certificates.";

export const homepageMetadata: Metadata = {
  title: {
    absolute: title,
  },
  description,
  metadataBase: new URL(siteUrl),
  openGraph: {
    title,
    description,
    url: siteUrl,
    siteName: "Let's Assist",
    type: "website",
    images: [
      {
        url: `${siteUrl}/opengraph-image`,
        width: 1200,
        height: 630,
        alt: "Let's Assist volunteer project tools",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
    images: [`${siteUrl}/opengraph-image`],
  },
  alternates: {
    canonical: siteUrl,
  },
};
