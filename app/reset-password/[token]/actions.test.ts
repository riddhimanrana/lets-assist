import { beforeEach, expect, mock, test } from "bun:test";

let exchange: "valid" | "missing" | "expired" | "other" | "mismatch" | "throw";
let update:
  | "valid"
  | "throw"
  | "mismatch"
  | "weak_password"
  | "insufficient_aal"
  | "denied";
let logout: "valid" | "throw" | "denied";
let events: string[];
const user = { id: "owner" };
const error = { message: "fake-provider-private-message" };
mock.module("@/lib/supabase/recovery-client", () => ({
  createRecoveryClient: async () => ({
    exchangeCodeForSession: async (token: string) => {
      events.push("exchange");
      expect(token).toBe("fixture-link");
      if (exchange === "throw") throw new Error(error.message);
      if (exchange === "expired")
        return { data: { session: null, user: null }, error };
      return {
        data: {
          session: { user: exchange === "mismatch" ? { id: "other" } : user },
          user,
          redirectType:
            exchange === "missing"
              ? null
              : exchange === "other"
                ? "signup"
                : "recovery",
        },
        error: null,
      };
    },
    updateUser: async (input: { password: string }) => {
      events.push("update");
      expect(input.password).toBe("Fictional-phrase-42");
      if (update === "throw") throw new Error(error.message);
      return update === "mismatch"
        ? { data: { user: { id: "other" } }, error: null }
        : update === "valid"
          ? { data: { user }, error: null }
          : { error: { ...error, code: update } };
    },
    signOut: async ({ scope }: { scope: string }) => {
      events.push("logout " + scope);
      if (logout === "throw") throw new Error(error.message);
      return { error: logout === "valid" ? null : error };
    },
  }),
}));
const { updatePassword } = await import("./actions");
function form(token = "fixture-link", password = "Fictional-phrase-42") {
  const data = new FormData();
  data.set("token", token);
  data.set("password", password);
  return data;
}
beforeEach(() => {
  exchange = "valid";
  update = "valid";
  logout = "valid";
  events = [];
});

test("invalid values never consume the link", async () => {
  expect(
    (await updatePassword(form("fixture-link", "weak"))).error?.password,
  ).toBeTruthy();
  expect((await updatePassword(form(" "))).error?.server).toBeTruthy();
  expect(events).toEqual([]);
});
test("no exchange, non-recovery links and mismatched account results cannot change any password", async () => {
  for (const mode of [
    "expired",
    "missing",
    "other",
    "mismatch",
    "throw",
  ] as const) {
    exchange = mode;
    events = [];
    const response = await updatePassword(form());
    expect(response.error?.server).toBeTruthy();
    expect(JSON.stringify(response)).not.toContain("fake-provider");
    expect(events).toEqual(
      mode === "expired" || mode === "throw"
        ? ["exchange"]
        : ["exchange", "logout local"],
    );
  }
});
test("policy, identity and network failures only clear the temporary session and never echo provider text", async () => {
  for (const mode of [
    "weak_password",
    "insufficient_aal",
    "denied",
    "mismatch",
    "throw",
  ] as const) {
    update = mode;
    events = [];
    const response = await updatePassword(form());
    expect(response.error?.server).toBeTruthy();
    expect(JSON.stringify(response)).not.toContain("fake-provider");
    expect(events).toEqual(["exchange", "update", "logout local"]);
  }
});
test("a confirmed update signs out globally and reports any unconfirmed session cleanup separately", async () => {
  for (const mode of ["valid", "denied", "throw"] as const) {
    logout = mode;
    events = [];
    const response = await updatePassword(form());
    expect(response.success).toBe(true);
    if (response.success)
      expect(Boolean(response.signOutWarning)).toBe(mode !== "valid");
    expect(events).toEqual(["exchange", "update", "logout global"]);
  }
});
