import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import type { SendEmailParams, SendEmailResult } from "@/services/email";
import { readOutreachCsv } from "./import";
mock.module("server-only", () => ({}));
const { dispatchOutreach } = await import("./dispatch");
const { GET: cron } =
  await import("@/app/api/cron/organization-outreach/route");
const { GET: unsubscribePage, POST: unsubscribePost } =
  await import("@/app/unsubscribe/organization/[token]/route");

const keys = [
  "NEXT_PUBLIC_SITE_URL",
  "NEXT_PUBLIC_SUPABASE_URL",
  "ORGANIZATION_EMAIL_FROM",
  "ORGANIZATION_OUTREACH_WORKER_ENABLED",
  "ORGANIZATION_OUTREACH_WORKER_TOKEN",
] as const;
const before = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
beforeAll(() => {
  process.env.NEXT_PUBLIC_SITE_URL = "https://events.example.org";
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost:54321";
  process.env.ORGANIZATION_EMAIL_FROM = "Approved <updates@example.org>";
  process.env.ORGANIZATION_OUTREACH_WORKER_ENABLED = "false";
  process.env.ORGANIZATION_OUTREACH_WORKER_TOKEN = "outreach-fixture";
});
afterAll(() => {
  for (const key of keys) {
    if (before[key] === undefined) delete process.env[key];
    else process.env[key] = before[key];
  }
});

test("CSV preview handles BOMs, quoted fields, duplicates, invalid values and extra columns", async () => {
  const file = new File(
    [
      '\uFEFFName,Email\r\n"Fictional, Person",ONE@example.org\r\nOther,one@example.org\nInvalid,not-an-address\nShort\nThird,two@example.net\n',
    ],
    "contacts.csv",
  );
  expect(await readOutreachCsv(file)).toEqual({
    emails: ["one@example.org", "two@example.net"],
    sample: ["one@example.org", "two@example.net"],
    validCount: 2,
    duplicateCount: 1,
    invalidCount: 2,
  });
});
test.each([
  ["email,email\na@b.com,c@d.com", "exactly one"],
  ['email,name\na@b.com,"unterminated', "quoted field"],
  ["name,email\nonly,bad", "no valid"],
  ["email\n" + "a@b.com\n".repeat(2001), "2,000"],
  ["x".repeat(512 * 1024 + 1), "512 KB"],
])(
  "malformed or oversized contact files are refused",
  async (input, message) => {
    await expect(readOutreachCsv(input)).rejects.toThrow(message);
  },
);

const claim = {
  state: "sending",
  deliveryId: "delivery",
  claimId: "lease",
  campaignId: "campaign",
  organizationId: "org",
  organizationName: "Example Garden",
  projectId: "project",
  email: "volunteer@example.org",
  unsubscribeToken: "fixture-token",
  subject: "Planting day",
  body: "Come volunteer.",
};
const accepted: SendEmailResult = {
  outcome: "accepted",
  success: true,
  skipped: false,
  phase: "provider_response",
  messageId: "provider-id",
  transport: "resend",
  data: { id: "provider-id" },
};
async function run(result: SendEmailResult) {
  const claims = [{ state: "suppressed" }, claim];
  const receipts: Record<string, unknown>[] = [];
  const messages: SendEmailParams[] = [];
  const summary = await dispatchOutreach(
    {
      async rpc(name, args) {
        if (name === "claim_organization_outreach_email")
          return { data: claims.shift() ?? null, error: null };
        if (name !== "settle_organization_outreach_email" || !args)
          throw new Error("Unexpected operation");
        receipts.push(args);
        return { data: null, error: null };
      },
    },
    async (input) => {
      messages.push(input);
      return result;
    },
  );
  return { summary, receipts, messages };
}
test("dispatch uses only the configured sender, one recipient, a stable key, and a real unsubscribe action", async () => {
  const { summary, receipts, messages } = await run(accepted);
  expect(summary).toEqual({ processed: 2 });
  expect(messages).toHaveLength(1);
  expect(messages[0]).toMatchObject({
    to: "volunteer@example.org",
    from: "Example Garden <updates@example.org>",
    idempotencyKey: "organization-event/delivery",
    headers: {
      "List-Unsubscribe":
        "<https://events.example.org/unsubscribe/organization/fixture-token>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  });
  expect(messages[0].text).toContain(
    "https://events.example.org/projects/project",
  );
  expect(receipts).toEqual([
    {
      p_delivery: "delivery",
      p_claim: "lease",
      p_state: "accepted",
      p_provider: "provider-id",
      p_code: "resend",
      p_retry_after: null,
    },
  ]);
});
test("ambiguity is terminal and a definite throttle uses the provider retry interval", async () => {
  const ambiguous = await run({
    outcome: "unknown_outcome",
    success: false,
    skipped: false,
    phase: "provider_request",
    code: "network_error",
    status: null,
    error: "Unknown",
  });
  expect(ambiguous.receipts[0].p_state).toBe("unknown");
  const throttled = await run({
    outcome: "retryable_pre_send",
    success: false,
    skipped: false,
    phase: "provider_response",
    code: "rate_limit_exceeded",
    status: 429,
    error: "Throttled",
    retryAfterSeconds: 93,
  });
  expect(throttled.receipts[0]).toMatchObject({
    p_state: "queued",
    p_retry_after: 93,
  });
});
test("cron requires a secret and has a working off switch before touching the queue", async () => {
  const url = "https://events.example.org/api/cron/organization-outreach";
  expect((await cron(new Request(url))).status).toBe(401);
  expect(
    await (
      await cron(
        new Request(url, {
          headers: { Authorization: "Bearer outreach-fixture" },
        }),
      )
    ).json(),
  ).toEqual({ enabled: false });
});
test("link prefetch renders confirmation and malformed POSTs cannot unsubscribe", async () => {
  const html = await unsubscribePage();
  expect(await html.text()).toContain('<form method="post">');
  const url =
    "https://events.example.org/unsubscribe/organization/aeb00000-0000-4000-8000-000000000001";
  expect(
    (
      await unsubscribePost(
        new Request(url, {
          method: "POST",
          body: new URLSearchParams({ unrelated: "value" }),
        }),
        {
          params: Promise.resolve({
            token: "aeb00000-0000-4000-8000-000000000001",
          }),
        },
      )
    ).status,
  ).toBe(400);
});
