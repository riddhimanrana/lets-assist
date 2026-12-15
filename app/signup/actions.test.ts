import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

mock.module("server-only", () => ({}));

const environmentKeys = [
  "NODE_ENV",
  "NEXT_PUBLIC_SITE_URL",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_REMOTE_SUPABASE_URL",
  "VERCEL_URL",
  "VERCEL_BRANCH_URL",
  "VERCEL",
  "VERCEL_ENV",
  "E2E_TEST_MODE",
  "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
  "TURNSTILE_SECRET_KEY",
  "TURNSTILE_BYPASS",
];
const originalEnvironment = Object.fromEntries(
  environmentKeys.map((key) => [key, process.env[key]]),
);
afterEach(() => {
  for (const key of environmentKeys) {
    const original = originalEnvironment[key];
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  }
});

let requestHost = "lets-assist.com";
const redirects: string[] = [];

class RedirectSignal extends Error {}

mock.module("next/headers", () => ({
  headers: async () => new Headers({ host: requestHost }),
}));

mock.module("next/navigation", () => ({
  redirect: (destination: string) => {
    redirects.push(destination);
    throw new RedirectSignal(destination);
  },
}));

let blacklisted = false;
let blacklistQueryError: { message: string } | null = null;
let createClientCalls = 0;
let signUpCalls = 0;
let resendCalls = 0;
let oauthCalls = 0;
const verifierCookieHosts: string[] = [];
let signUpResult: {
  data: { user: { identities?: unknown[] } | null };
  error: { message: string; code?: string; reasons?: unknown } | null;
};
let resendError: { message: string; status?: number } | null = null;
let oauthError: { message: string } | null = null;
let capturedResendOptions: Record<string, string> | undefined;

mock.module("@/lib/supabase/server", () => ({
  createClient: async () => {
    createClientCalls += 1;
    return {
      auth: {
        signUp: async () => {
          signUpCalls += 1;
          verifierCookieHosts.push(requestHost);
          return signUpResult;
        },
        resend: async (input: { options: Record<string, string> }) => {
          resendCalls += 1;
          verifierCookieHosts.push(requestHost);
          capturedResendOptions = input.options;
          return { error: resendError };
        },
        signInWithOAuth: async () => {
          oauthCalls += 1;
          verifierCookieHosts.push(requestHost);
          return {
            data: { url: "https://accounts.example/auth" },
            error: oauthError,
          };
        },
      },
    };
  },
}));

mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    from: (table: string) => {
      if (table !== "banned_emails")
        throw new Error(`unexpected table ${table}`);
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: blacklisted ? { email: "blocked@local.test" } : null,
              error: blacklistQueryError,
            }),
          }),
        }),
      };
    },
  }),
}));

const { resendVerificationEmail, signInWithGoogle, signup } =
  await import("./actions");

function signupForm(email = "person@local.test") {
  const form = new FormData();
  form.set("fullName", "Test Person");
  form.set("email", email);
  form.set("phone", "");
  form.set("password", "ValidPassword123!");
  form.set("turnstileToken", "captcha-token");
  return form;
}

beforeEach(() => {
  Object.assign(process.env, { NODE_ENV: "test" });
  requestHost = "lets-assist.com";
  redirects.length = 0;
  blacklisted = false;
  blacklistQueryError = null;
  createClientCalls = 0;
  signUpCalls = 0;
  resendCalls = 0;
  oauthCalls = 0;
  verifierCookieHosts.length = 0;
  capturedResendOptions = undefined;
  signUpResult = {
    data: { user: { identities: [{ provider: "email" }] } },
    error: null,
  };
  resendError = null;
  oauthError = null;
  process.env.NEXT_PUBLIC_SITE_URL = "https://lets-assist.com";
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://synthetic.supabase.co";
  delete process.env.NEXT_PUBLIC_REMOTE_SUPABASE_URL;
  delete process.env.VERCEL_URL;
  delete process.env.VERCEL_BRANCH_URL;
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  delete process.env.E2E_TEST_MODE;
  delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  delete process.env.TURNSTILE_SECRET_KEY;
  delete process.env.TURNSTILE_BYPASS;
});

describe("signup enumeration resistance", () => {
  test("a missing captcha token never reaches Supabase Auth", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      TURNSTILE_BYPASS: "true",
    });
    const form = signupForm();
    form.delete("turnstileToken");

    expect(await signup(form)).toEqual({
      error: {
        server: ["Complete the security check, then try again."],
      },
    });
    expect(createClientCalls).toBe(0);
    expect(signUpCalls).toBe(0);
  });

  test("a stale test flag cannot replace verification or claim an account was created", async () => {
    Object.assign(process.env, {
      NODE_ENV: "production",
      E2E_TEST_MODE: "true",
    });
    const form = signupForm();
    form.delete("turnstileToken");
    expect(await signup(form)).toEqual({
      error: { server: ["Complete the security check, then try again."] },
    });
    expect(signUpCalls).toBe(0);
    expect(await signup(signupForm())).toMatchObject({ success: true });
    expect(signUpCalls).toBe(1);
  });

  test("shared-local signup proceeds when Turnstile is not configured", async () => {
    Object.assign(process.env, {
      NODE_ENV: "development",
      NEXT_PUBLIC_SITE_URL: "http://localhost:3000",
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
    });
    requestHost = "localhost:3000";
    const form = signupForm();
    form.delete("turnstileToken");

    expect(await signup(form)).toEqual({
      success: true,
      email: "person@local.test",
      message:
        "If this address can be registered, a confirmation email is on its way. Otherwise, sign in or request another verification email.",
    });
    expect(signUpCalls).toBe(1);
    expect(verifierCookieHosts).toEqual(["localhost:3000"]);
  });

  const nonlocalConfigurations: Array<
    [string, Record<string, string | undefined>]
  > = [
    ["a remote site", { NEXT_PUBLIC_SITE_URL: "https://lets-assist.com" }],
    [
      "a remote Supabase endpoint",
      { NEXT_PUBLIC_SUPABASE_URL: "https://synthetic.supabase.co" },
    ],
    [
      "an alternate remote Supabase endpoint",
      { NEXT_PUBLIC_REMOTE_SUPABASE_URL: "https://synthetic.supabase.co" },
    ],
    ["a hosted runtime", { VERCEL: "1" }],
    ["a Preview runtime", { VERCEL_ENV: "preview" }],
    ["a missing Supabase endpoint", { NEXT_PUBLIC_SUPABASE_URL: undefined }],
  ];
  test.each(nonlocalConfigurations)(
    "local bypass cannot waive signup verification with %s",
    async (_label, configuration) => {
      Object.assign(process.env, {
        NODE_ENV: "development",
        TURNSTILE_BYPASS: "true",
        NEXT_PUBLIC_SITE_URL: "http://localhost:3000",
        NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
      });
      for (const [key, value] of Object.entries(configuration)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      requestHost = "localhost:3000";
      const form = signupForm();
      form.delete("turnstileToken");
      expect(await signup(form)).toEqual({
        error: { server: ["Complete the security check, then try again."] },
      });
      expect(createClientCalls).toBe(0);
      expect(signUpCalls).toBe(0);
      expect(verifierCookieHosts).toEqual([]);
    },
  );

  test("blacklisted, new, and existing addresses receive the same public success", async () => {
    blacklisted = true;
    const blockedResult = await signup(signupForm("blocked@local.test"));
    expect(signUpCalls).toBe(0);

    blacklisted = false;
    const newResult = await signup(signupForm("blocked@local.test"));
    expect(signUpCalls).toBe(1);

    signUpResult = { data: { user: { identities: [] } }, error: null };
    const existingResult = await signup(signupForm("blocked@local.test"));

    expect(blockedResult).toEqual(newResult);
    expect(existingResult).toEqual(newResult);
  });

  test("unexpected provider failures return only a generic public error", async () => {
    signUpResult = {
      data: { user: null },
      error: { message: "SMTP api key secret-provider-detail" },
    };

    const result = await signup(signupForm());
    expect(JSON.stringify(result)).not.toContain("secret-provider-detail");
    expect(result).toEqual({
      error: {
        server: [
          "Unable to complete registration. Please try again or contact support.",
        ],
      },
    });
  });
});

describe("signup weak password feedback", () => {
  const RAW_PROVIDER_MESSAGE =
    "Password should contain at least one character of each: abc, 123. raw-provider-detail";

  function rejectPassword(reasons: unknown, code = "weak_password") {
    signUpResult = {
      data: { user: null },
      error: { message: RAW_PROVIDER_MESSAGE, code, reasons },
    };
  }

  function passwordMessage(result: Awaited<ReturnType<typeof signup>>) {
    expect(result.success).toBeUndefined();
    expect(result.error?.server).toBeUndefined();
    expect(result.error?.password).toHaveLength(1);
    return result.error?.password?.[0] ?? "";
  }

  test("length reason asks for a longer password", async () => {
    rejectPassword(["length"]);
    expect(passwordMessage(await signup(signupForm()))).toBe(
      "Use a longer password.",
    );
  });

  test("characters reason asks for more character types", async () => {
    rejectPassword(["characters"]);
    expect(passwordMessage(await signup(signupForm()))).toBe(
      "Include uppercase and lowercase letters, numbers, and symbols.",
    );
  });

  test("pwned reason names a commonly used or compromised password", async () => {
    rejectPassword(["pwned"]);
    expect(passwordMessage(await signup(signupForm()))).toBe(
      "This password is commonly used or compromised. Choose a different one.",
    );
  });

  test("reuse reason asks for a password not used before", async () => {
    rejectPassword(["reuse"]);
    expect(passwordMessage(await signup(signupForm()))).toBe(
      "Choose a password you have not used before.",
    );
  });

  test("combined reasons produce one message in a fixed order", async () => {
    rejectPassword(["pwned", "length", "characters"]);
    expect(passwordMessage(await signup(signupForm()))).toBe(
      "Use a longer password. Include uppercase and lowercase letters, numbers, and symbols. This password is commonly used or compromised. Choose a different one.",
    );
  });

  test("known reasons are kept when mixed with unknown ones", async () => {
    rejectPassword(["future_reason", "pwned"]);
    expect(passwordMessage(await signup(signupForm()))).toBe(
      "This password is commonly used or compromised. Choose a different one.",
    );
  });

  test("weak_password with unknown or missing reasons asks for a stronger password", async () => {
    rejectPassword(["future_reason"]);
    expect(passwordMessage(await signup(signupForm()))).toBe(
      "Choose a stronger password.",
    );

    rejectPassword(undefined);
    expect(passwordMessage(await signup(signupForm()))).toBe(
      "Choose a stronger password.",
    );

    rejectPassword("length");
    expect(passwordMessage(await signup(signupForm()))).toBe(
      "Choose a stronger password.",
    );
  });

  test("same_password is not classified because it would reveal an existing account", async () => {
    rejectPassword(["same_password"]);
    const message = passwordMessage(await signup(signupForm()));
    expect(message).toBe("Choose a stronger password.");
    expect(message).not.toContain("used before");
  });

  test("raw provider text never reaches the caller", async () => {
    rejectPassword(["length", "pwned"]);
    const result = await signup(signupForm());
    expect(JSON.stringify(result)).not.toContain("raw-provider-detail");
    expect(JSON.stringify(result)).not.toContain("abc, 123");
  });

  test("an unrelated coded error stays a generic server error", async () => {
    rejectPassword(["length"], "signup_disabled");
    const result = await signup(signupForm());
    expect(result.error?.password).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain("raw-provider-detail");
    expect(result).toEqual({
      error: {
        server: [
          "Unable to complete registration. Please try again or contact support.",
        ],
      },
    });
  });
});

describe("signup resend enumeration resistance", () => {
  test("blacklist, provider success, and provider failure are indistinguishable", async () => {
    blacklisted = true;
    const blocked = await resendVerificationEmail("blocked@local.test");
    expect(resendCalls).toBe(0);

    blacklisted = false;
    const sent = await resendVerificationEmail("blocked@local.test");
    expect(resendCalls).toBe(1);

    resendError = {
      message: "recipient not found: secret-provider-detail",
      status: 400,
    };
    const providerFailure = await resendVerificationEmail("blocked@local.test");

    expect(blocked).toEqual(sent);
    expect(providerFailure).toEqual(sent);
    expect(JSON.stringify(providerFailure)).not.toContain(
      "secret-provider-detail",
    );
  });

  test("invalid input receives the same response without reaching provider or blacklist", async () => {
    const result = await resendVerificationEmail("not-an-email");
    expect(result).toEqual({
      success: true,
      message:
        "If this address can receive a verification email, one is on its way.",
    });
    expect(resendCalls).toBe(0);
  });
});

describe("signup PKCE producer host preflight", () => {
  test("a hosted alias redirects before clients, provider calls, or verifier cookies", async () => {
    requestHost = "stale-alias.example";

    await expect(
      signInWithGoogle("/plugins/dvhs-csf/connect?class=2027", {
        staffToken: "staff-token-1",
        orgUsername: "dvhs-csf",
      }),
    ).rejects.toBeInstanceOf(RedirectSignal);
    expect(redirects).toEqual([
      "https://lets-assist.com/signup?redirect=%2Fplugins%2Fdvhs-csf%2Fconnect%3Fclass%3D2027&staff_token=staff-token-1&org=dvhs-csf",
    ]);
    expect(createClientCalls).toBe(0);
    expect(oauthCalls).toBe(0);
    expect(verifierCookieHosts).toHaveLength(0);
  });

  test("same-port loopback resend keeps verifier cookie and callback hosts equal", async () => {
    process.env.NEXT_PUBLIC_SITE_URL = "http://localhost:3012";
    requestHost = "127.0.0.1:3012";

    await resendVerificationEmail("person@local.test", "captcha-token");

    expect(verifierCookieHosts).toEqual(["127.0.0.1:3012"]);
    expect(new URL(capturedResendOptions?.emailRedirectTo as string).host).toBe(
      verifierCookieHosts[0],
    );
  });
});
