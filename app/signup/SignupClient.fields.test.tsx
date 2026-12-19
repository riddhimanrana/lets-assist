import { expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import * as turnstile from "@/components/ui/turnstile";

mock.module("next/navigation", () => ({
  useRouter: () => ({ push: () => {} }),
  unstable_rethrow: () => {},
}));
mock.module("./actions", () => ({
  signup: async () => ({}),
  signInWithGoogle: async () => ({}),
}));
mock.module("@/components/ui/turnstile", () => ({
  ...turnstile,
  TurnstileComponent: () => (
    <iframe title="Signup check fixture" width="300" height="65" />
  ),
}));
const { default: SignupClient } = await import("./SignupClient");

const html = renderToStaticMarkup(
  <SignupClient redirectPath="/organization/create" />,
);
test("signup sends no credentials by GET while scripts load", () => {
  expect(html).toMatch(/<form\b[^>]*method="post"/iu);
  expect(html).toContain('data-hydrated="false"');
  expect(html).toContain("Sign up to set up your organization");
  const buttons = html.match(/<button\b[^>]*>/gu) ?? [];
  expect(buttons.length).toBeGreaterThanOrEqual(2);
  for (const button of buttons.filter(
    (tag) => !tag.includes("aria-expanded"),
  )) {
    expect(button).toMatch(/\sdisabled(=|\s|>)/u);
  }
});

test("signup exposes mobile keyboards, password manager hints and a scrollable challenge", () => {
  for (const [id, autocomplete, type] of [
    ["email", "email", "email"],
    ["phone", "tel", "tel"],
    ["password", "new-password", "password"],
    ["fullName", "name", ""],
  ]) {
    const tag =
      html.match(new RegExp(`<input\\b[^>]*\\bid="${id}"[^>]*>`, "u"))?.[0] ??
      "";
    expect(tag.toLowerCase()).toContain(`autocomplete="${autocomplete}"`);
    if (type) expect(tag).toContain(`type="${type}"`);
    expect(html).toContain(`for="${id}"`);
  }
  expect(html).toContain('class="w-full min-w-0 overflow-x-auto"');
  expect(html).toContain('title="Signup check fixture"');
});
