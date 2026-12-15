import {
  analyticsPrivacyConfig,
  publicAnalyticsUrl,
  shouldInitializeAnalytics,
} from "./lib/analytics-privacy";

const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();
let requested = false;

function loadForPublicPage(destination: string) {
  if (
    requested ||
    !token ||
    typeof window === "undefined" ||
    !shouldInitializeAnalytics(
      window.location,
      process.env.NODE_ENV,
      process.env.NEXT_PUBLIC_VERCEL_ENV,
    ) ||
    window.navigator?.doNotTrack === "1" ||
    window.navigator?.doNotTrack === "yes"
  )
    return;
  let url: URL;
  try {
    url = new URL(destination, window.location.href);
  } catch {
    return;
  }
  if (url.origin !== window.location.origin || !publicAnalyticsUrl(url.href))
    return;
  requested = true;
  // Optional telemetry must never delay hydration or break navigation. The
  // privacy filter also checks the actual URL on *every* later pageview.
  void import("posthog-js")
    .then(({ default: posthog }) => {
      posthog.init(token, {
        ...analyticsPrivacyConfig(token),
        api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST,
      });
    })
    .catch(() => {
      // A blocked SDK stays disabled until the next document load.
    });
}

if (typeof window !== "undefined") loadForPublicPage(window.location.href);

// A direct visit to a private route doesn't require the SDK. Start on the
// first eligible client navigation. The SDK owns pageviews from then on.
export function onRouterTransitionStart(url: string) {
  loadForPublicPage(url);
}
