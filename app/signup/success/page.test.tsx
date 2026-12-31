import { expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

mock.module("../actions", () => ({ resendVerificationEmail: mock() }));
const { default: SignupSuccessPage, generateMetadata } = await import("./page");

const email = "volunteer+test@example.test";
const redirect = "/organization/join/invite?token=fictional&from=demo#join";

function authLink(html: string, to: "/login" | "/signup") {
  const href = html.match(/href="([^"]+)"/u)?.[1];
  if (!href) throw new Error("Missing account link");
  const url = new URL(href.replaceAll("&amp;", "&"), "https://example.test");
  expect(url.pathname).toBe(to);
  return [...url.searchParams].sort();
}

for (const [lang, heading, description, wait, login, invalid, start] of [
  [
    "en",
    "Check your email",
    "If you receive a verification email",
    "Resend in 60s",
    "Login",
    "Invalid Access",
    "Go to signup",
  ],
  [
    "es",
    "Revisa tu correo",
    "Si recibes un correo de verificación",
    "Reenviar en 60 s",
    "Iniciar sesión",
    "Acceso no válido",
    "Ir al registro",
  ],
  [
    "zh",
    "请查收邮件",
    "如果你收到了",
    "60 秒后可重新发送",
    "登录",
    "无法访问此页面",
    "前往注册",
  ],
] as const) {
  const continuation: [string, string][] = [["redirect", redirect]];
  if (lang !== "en") continuation.unshift(["lang", lang]);

  test(`${lang} gives conditional verification instructions and keeps the login destination private`, async () => {
    const searchParams = Promise.resolve({
      lang,
      email,
      redirect,
      staff_token: "ignore-me",
    });
    const html = renderToStaticMarkup(
      await SignupSuccessPage({ searchParams }),
    );
    expect(html.match(/<h1>.*?<\/h1>/gu)).toEqual([`<h1>${heading}</h1>`]);
    expect(html).toContain(description);
    expect(html).toContain(wait);
    expect(html).toContain(login);
    expect(html).not.toContain("Account Created");
    expect(html).not.toContain("ignore-me");
    expect(html).not.toContain(email);
    expect(authLink(html, "/login")).toEqual(continuation);
    // The login link must be the only place that includes the invitation.
    expect(html.match(/fictional/gu)).toEqual(["fictional"]);
    const metadata = await generateMetadata({ searchParams });
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.description).toContain(description);
    expect(metadata.title).toEqual({ absolute: heading + " - Let's Assist" });
    expect(metadata.alternates?.canonical).toBe(
      "https://lets-assist.com/signup/success",
    );
    expect(JSON.stringify(metadata)).not.toMatch(
      /fictional|volunteer\+test|ignore-me/u,
    );
  });

  test(`${lang} offers a localized signup link without a resend for missing or ambiguous email`, async () => {
    for (const value of [undefined, "not-an-address", [email, email]]) {
      const searchParams = Promise.resolve({ lang, redirect, email: value });
      const html = renderToStaticMarkup(
        await SignupSuccessPage({ searchParams }),
      );
      expect(html).toContain(`<h1>${invalid}</h1>`);
      expect(html).toContain(start);
      expect(html).not.toContain("<button");
      expect(authLink(html, "/signup")).toEqual(continuation);
    }
  });
}

test("repeated and unsupported languages fall back to English and unsafe destinations are dropped", async () => {
  for (const lang of ["fr", ["zh", "es"]]) {
    for (const invalid of ["//other.test", [redirect, redirect]]) {
      const searchParams = Promise.resolve({ lang, email, redirect: invalid });
      const html = renderToStaticMarkup(
        await SignupSuccessPage({ searchParams }),
      );
      expect(html).toContain("<h1>Check your email</h1>");
      expect(authLink(html, "/login")).toEqual([]);
    }
  }
});
