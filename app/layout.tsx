// app/layout.tsx
import type { Metadata } from "next";
import { Analytics } from "@vercel/analytics/next";
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import "./globals.css";
import { SpeedInsights } from "@vercel/speed-insights/next";
import Navbar from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { MainContent } from "@/components/layout/MainContent";
import { SkipToContentLink } from "@/components/layout/SkipToContentLink";
import localFont from "next/font/local";

import { Toaster } from "@/components/ui/sonner";
import { QueryMessageToast } from "@/components/shared/QueryMessageToast";
import CalendarOAuthCallbackHandler from "@/components/calendar/CalendarOAuthCallbackHandler";
import { Suspense } from "react";
import SystemStickyBanner from "@/components/layout/SystemStickyBanner";
import { AppProviders } from "@/components/providers/AppProviders";
import { INITIAL_THEME_SCRIPT } from "@/lib/theme/apply-initial-theme";

export const metadata: Metadata = {
  title: {
    template: "%s - Let's Assist",
    default: "Let's Assist",
  },
  description:
    "Find volunteering opportunities and connect with organizations in need of your help.",
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL ?? "https://lets-assist.com",
  ),
  keywords: [
    "volunteering",
    "volunteer opportunities",
    "community service",
    "nonprofit",
    "volunteer hours",
    "PVSA",
    "volunteer tracking",
  ],
  authors: [{ name: "Let's Assist" }],
  creator: "Let's Assist",
  publisher: "Let's Assist",
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  openGraph: {
    type: "website",
    locale: "en_US",
    url: process.env.NEXT_PUBLIC_SITE_URL ?? "https://lets-assist.com",
    siteName: "Let's Assist",
    title: "Let's Assist",
    description:
      "Find volunteering opportunities and connect with organizations in need of your help.",
    images: [
      {
        url: "/opengraph-image",
        width: 1200,
        height: 630,
        alt: "Let's Assist",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Let's Assist",
    description:
      "Find volunteering opportunities and connect with organizations in need of your help.",
    images: ["/opengraph-image"],
  },
};

// Keep the optional display faces available without preloading them on every route.
const overusedgrotesk = localFont({
  preload: false,
  src: "../public/fonts/OverusedGrotesk-VF.woff2",
  display: "swap",
  variable: "--font-overusedgrotesk",
  weight: "300 900",
  style: "normal",
});

const nohemi = localFont({
  preload: false,
  src: "../public/fonts/Nohemi Font Family/Nohemi-VF-BF6438cc58ad63d.ttf",
  display: "swap",
  variable: "--font-nohemi",
  weight: "100 900",
  style: "normal",
});

const cheeseMilky = localFont({
  src: "./fonts/cheese-milky.otf",
  preload: false,
  display: "swap",
  variable: "--font-cheese-milky",
  weight: "400",
  style: "normal",
});

const enableSpeedInsights = process.env.VERCEL === "1";

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`scroll-pt-14 lg:scroll-pt-0 ${GeistSans.className} ${GeistSans.variable} ${GeistMono.variable} ${overusedgrotesk.variable} ${nohemi.variable} ${cheeseMilky.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script
          id="initial-theme"
          dangerouslySetInnerHTML={{ __html: INITIAL_THEME_SCRIPT }}
        />
      </head>
      <body className="antialiased">
        <AppProviders>
          <div className="bg-background text-foreground min-h-screen flex flex-col w-full">
            <SkipToContentLink />
            <SystemStickyBanner />
            <Navbar />
            <Toaster richColors />
            <MainContent>{children}</MainContent>
            <Suspense fallback={null}>
              <QueryMessageToast />
            </Suspense>
            <Footer />
            {enableSpeedInsights ? <Analytics /> : null}
            {enableSpeedInsights ? <SpeedInsights /> : null}
            <Suspense fallback={null}>
              <CalendarOAuthCallbackHandler />
            </Suspense>
          </div>
        </AppProviders>
      </body>
    </html>
  );
}
