// Bundled only into an intercepted synthetic document in analytics-privacy.spec.
import posthog from "posthog-js";
import { analyticsPrivacyConfig } from "../../../lib/analytics-privacy";

const token = "phc_synthetic_offline_browser";
posthog.init(token, {
  ...analyticsPrivacyConfig(token),
  api_host: "https://telemetry.invalid",
  // Allow the automated browser to exercise the actual SDK queue. Do not
  // disable the bot filter or change batching on the application client.
  opt_out_useragent_filter: true,
  request_batching: false,
});
