import { beforeEach, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import * as turnstile from "@/components/ui/turnstile";

const token = "00000000-0000-4000-8000-000000000001";
const path = `/organization/join/invite?token=${token}`;
const code = `/organization/join?code=013456&org=${token}`;
let signedIn = false;
mock.module("server-only", () => ({}));
mock.module("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));
mock.module("@/app/login/actions", () => ({
  applyPostLoginAffiliations: mock(),
  continueSavedStaffInvitation: mock(),
  signInWithGoogle: mock(),
}));
mock.module("@/app/signup/actions", () => ({
  signup: mock(),
  signInWithGoogle: mock(),
}));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({ user: signedIn ? { id: "actor" } : null }),
}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => {
    throw new Error("Auth pages must not read imported personal details.");
  },
}));
mock.module("@/components/ui/turnstile", () => ({
  ...turnstile,
  TurnstileComponent: () => null,
}));
const { default: Login } = await import("./page");
const { default: Signup } = await import("../signup/page");

beforeEach(() => {
  signedIn = false;
});

for (const key of ["invite_token", "token", "member_token"]) {
  test(`legacy ${key} becomes a single invitation continuation`, async () => {
    const searchParams = Promise.resolve({
      [key]: token,
      org: "fictional-org",
      email: "private@example.test",
    });
    const query = new URLSearchParams({ redirect: path });
    const login = renderToStaticMarkup(await Login({ searchParams }));
    const signup = renderToStaticMarkup(await Signup({ searchParams }));
    expect(login).toContain(`href="/signup?${query}"`);
    expect(signup).toContain(`href="/login?${query}"`);
    for (const html of [login, signup]) {
      expect(html).not.toContain("private@example.test");
      expect(html).toContain("email address that received your invitation");
    }
    signedIn = true;
    await expect(Login({ searchParams })).rejects.toThrow(`redirect:${path}`);
    await expect(Signup({ searchParams })).rejects.toThrow(`redirect:${path}`);
  });
}

test("switching between signup and login preserves a code with its organization binding", async () => {
  const searchParams = Promise.resolve({ redirect: code });
  const query = new URLSearchParams({ redirect: code });
  const login = renderToStaticMarkup(await Login({ searchParams }));
  const signup = renderToStaticMarkup(await Signup({ searchParams }));
  expect(login).toContain(`href="/signup?${query}"`);
  expect(signup).toContain(`href="/login?${query}"`);
  expect(signup).toContain('type="email"');
  expect(signup).toContain('type="tel"');
  expect(signup).toContain('autoComplete="new-password"');
});
