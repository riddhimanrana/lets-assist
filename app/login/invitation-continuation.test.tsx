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

function switchLink(html: string, target: "/signup" | "/login") {
  const href = html.match(new RegExp(`href="(${target}[^"]*)"`, "u"))?.[1];
  if (!href) throw new Error(`Missing link to ${target}`);
  return new URL(href.replaceAll("&amp;", "&"), "https://example.test")
    .searchParams;
}

for (const lang of ["es", "zh"] as const) {
  test(`${lang} keeps invitation details private and preserves the destination in both forms`, async () => {
    const searchParams = Promise.resolve({
      lang,
      invite_token: token,
      email: "private@example.test",
    });
    const login = renderToStaticMarkup(await Login({ searchParams }));
    const signup = renderToStaticMarkup(await Signup({ searchParams }));
    expect(login).toContain(
      lang === "es" ? "¿Olvidaste tu contraseña?" : "忘记密码？",
    );
    expect(signup).toContain(
      lang === "es" ? "Teléfono (opcional)" : "电话号码（可选）",
    );
    expect(signup).toContain(
      lang === "es" ? "Requisitos de la contraseña" : "密码要求",
    );
    expect(signup).toContain(lang === "es" ? "(pendiente)" : "（尚未满足）");
    for (const [html, target] of [
      [login, "/signup"],
      [signup, "/login"],
    ] as const) {
      expect(html).toContain(
        lang === "es" ? "donde recibiste la invitación" : "收到邀请的邮箱",
      );
      expect(html).toContain(
        lang === "es" ? "Preparando la verificación" : "正在准备安全验证",
      );
      expect(html).not.toContain("private@example.test");
      expect([...switchLink(html, target)].sort()).toEqual([
        ["lang", lang],
        ["redirect", path],
      ]);
    }
    signedIn = true;
    await expect(Login({ searchParams })).rejects.toThrow(`redirect:${path}`);
    await expect(Signup({ searchParams })).rejects.toThrow(`redirect:${path}`);
  });

  test(`${lang} keeps a staff invitation and nested query intact when switching forms`, async () => {
    const params = {
      lang,
      staff_token: "fictional",
      org: "demo",
      redirect: code,
      email: "demo+staff@example.test",
    };
    const searchParams = Promise.resolve(params);
    const login = renderToStaticMarkup(await Login({ searchParams }));
    const signup = renderToStaticMarkup(await Signup({ searchParams }));
    expect(signup).toContain(
      lang === "es" ? "Invitación para unirte al equipo" : "工作人员邀请",
    );
    expect(Object.fromEntries(switchLink(login, "/signup"))).toEqual(params);
    expect(Object.fromEntries(switchLink(signup, "/login"))).toEqual(params);
  });
}

test("unsupported or repeated languages fall back to English", async () => {
  for (const lang of ["xx", ["es", "zh"]]) {
    const searchParams = Promise.resolve({ lang });
    const login = renderToStaticMarkup(await Login({ searchParams }));
    const signup = renderToStaticMarkup(await Signup({ searchParams }));
    expect(login).toContain("Forgot your password?");
    expect(login).toContain('href="/signup"');
    expect(signup).toContain("Create an account");
    expect(signup).toContain('href="/login"');
  }
});
