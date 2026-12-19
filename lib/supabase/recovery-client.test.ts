import { expect, mock, test } from "bun:test";

mock.module("server-only", () => ({}));
const writes: string[] = [];
const items = [
  "sb-fixture-auth-token",
  "sb-fixture-auth-token.1",
  "sb-fixture-auth-token-code-verifier",
  "sb-fixture-auth-token-flow-abcd-code-verifier.0",
  "sb-fixture-auth-token-flows-code-verifier",
  "sb-fixture-auth-token-code-verifier.other",
  "unrelated-code-verifier",
  "unrelated",
];
type Adapter = {
  getAll: () => { name: string }[];
  setAll: (changes: { name: string; value: string; options: {} }[]) => void;
};
let received: Adapter;
const fakeAuth = { fixture: true };
mock.module("next/headers", () => ({
  cookies: async () => ({
    getAll: () => items.map((name) => ({ name, value: "fixture" })),
    set: (name: string) => writes.push(name),
  }),
}));
mock.module("@supabase/ssr", () => ({
  createServerClient: (
    _url: unknown,
    _anon: unknown,
    options: { cookies: Adapter },
  ) => {
    received = options.cookies;
    return { auth: fakeAuth };
  },
}));
const { createRecoveryClient } = await import("./recovery-client");

test("the reset action can use PKCE storage but can neither read nor persist account sessions", async () => {
  expect((await createRecoveryClient()) as unknown).toBe(fakeAuth);
  const expected = items.slice(2, 5);
  expect(received.getAll().map((c) => c.name)).toEqual(expected);
  received.setAll(
    items.map((name) => ({ name, value: "synthetic", options: {} })),
  );
  expect(writes).toEqual(expected);
});
