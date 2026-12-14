import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { getCsfIsolatedSupabaseEnv } from "../../../scripts/local-dev/dv-local-env.mjs";
import { localTestPassword } from "./helpers";

test("plugin data cannot be read by anonymous or signed-in browser clients", async () => {
  const { url, anonKey } = getCsfIsolatedSupabaseEnv();
  const browserClient = createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  const assertBlocked = async () => {
    // A missing relation or network error is not evidence of access control.
    // Limit zero leaves no fixture data in a failure report.
    const { error, status } = await browserClient
      .schema("plugin_data")
      .from("csf_profiles")
      .select("id")
      .limit(0);
    expect([401, 403, 406]).toContain(status);
    expect(["42501", "PGRST106"]).toContain(error?.code);
  };
  await assertBlocked();
  const login = await browserClient.auth.signInWithPassword({
    email: "platform.admin@local.test",
    password: localTestPassword(),
  });
  expect(login.error).toBeNull();
  expect(Boolean(login.data.session)).toBe(true);
  try {
    await assertBlocked();
  } finally {
    await browserClient.auth.signOut({ scope: "local" });
  }
});
