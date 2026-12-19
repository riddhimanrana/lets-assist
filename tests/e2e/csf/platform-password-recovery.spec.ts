import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import {
  getCsfIsolatedSupabaseEnv,
  inspectCsfIsolatedWorkDir,
} from "../../../scripts/local-dev/dv-local-env.mjs";
import {
  expectNoHorizontalOverflow,
  localTestPassword,
  loginWithEmail,
} from "./helpers";

// Recovery links and form values are single-use test credentials. Never
// capture them in a trace, screenshot, test assertion or persistent fixture.
test.use({
  trace: "off",
  video: "off",
  screenshot: "off",
  viewport: { width: 320, height: 760 },
});

type MailSummary = {
  ID?: string;
  id?: string;
  Subject?: string;
  subject?: string;
  To?: { Address: string }[];
  to?: { address: string }[];
};
function localInbox() {
  const local = getCsfIsolatedSupabaseEnv();
  const owned = inspectCsfIsolatedWorkDir(process.env.CSF_ISOLATED_WORK_DIR);
  const api = new URL(local.url);
  if (
    !["localhost", "127.0.0.1"].includes(api.hostname) ||
    Number(api.port) !== owned.apiPort ||
    owned.mailpitPort !== owned.apiPort + 3
  )
    throw Error("Recovery tests need the owned loopback stack.");
  const mail = "http://127.0.0.1:" + owned.mailpitPort;
  return { local, api, mail };
}

async function matchingMessages(mail: string, email: string) {
  const query = new URL("/api/v1/search", mail);
  query.searchParams.set("query", "to:" + email);
  query.searchParams.set("limit", "20");
  const response = await fetch(query);
  if (!response.ok) throw Error("Local test inbox unavailable.");
  const result = (await response.json()) as { messages?: MailSummary[] };
  return (result.messages ?? []).flatMap((summary) => {
    const addresses =
      summary.To?.map((person) => person.Address) ??
      summary.to?.map((person) => person.address) ??
      [];
    const id = summary.ID ?? summary.id;
    return id &&
      addresses.length === 1 &&
      addresses[0] === email &&
      (summary.Subject ?? summary.subject) === "Reset Your Password"
      ? [id]
      : [];
  });
}

async function removeMessages(mail: string, email: string) {
  const ids = await matchingMessages(mail, email);
  if (!ids.length) return true;
  const result = await fetch(new URL("/api/v1/messages", mail), {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ IDs: ids }),
  });
  return result.ok;
}

async function followLocalRecovery(
  page: Page,
  mail: string,
  id: string,
  api: URL,
) {
  const response = await fetch(
    new URL("/api/v1/message/" + encodeURIComponent(id), mail),
  );
  if (!response.ok) throw Error("Could not read the fictional reset message.");
  const message = (await response.json()) as { HTML?: string; html?: string };
  const html = message.HTML ?? message.html ?? "";
  const href = html.match(
    /https?:\/\/[^\s"'<>]*\/auth\/v1\/verify\?[^\s"'<>]+/u,
  )?.[0];
  if (!href) throw Error("Recovery email has no provider link.");
  const link = new URL(href.replace(/&(amp|#38|#x26);/giu, "&"));
  if (
    link.origin !== api.origin ||
    link.username ||
    link.password ||
    link.pathname !== "/auth/v1/verify" ||
    link.searchParams.get("type") !== "recovery"
  )
    throw Error("Refusing a non-fixture verification link.");
  const next = new URL(link.searchParams.get("redirect_to") ?? "", api);
  if (
    next.origin !== new URL(page.url()).origin ||
    next.pathname !== "/auth/callback" ||
    next.searchParams.get("type") !== "recovery"
  )
    throw Error("Recovery callback leaves the verifier's browser origin.");
  try {
    await page.goto(link.href);
  } catch {
    throw Error("Local provider did not open the recovery page.");
  }
  const destination = new URL(page.url());
  expect(destination.pathname.startsWith("/reset-password/")).toBe(true);
  expect(destination.searchParams.get("redirect")).toBe("/certificates");
}

test("an emailed reset keeps the destination and grants no browser session until a new sign-in", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { local, mail, api } = localInbox();
  const admin = createClient(local.url, local.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const email = "recovery." + randomUUID() + "@local.test";
  const created = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    password: "First-" + randomUUID() + "-7",
    user_metadata: { full_name: "Fictional volunteer" },
  });
  const id = created.data.user?.id;
  if (!id || created.error)
    throw Error("Could not create the fictional recovery user.");
  try {
    const main = page.getByRole("main");
    await page.goto("/reset-password?redirect=%2Fcertificates");
    await expect(
      main.getByText("Secure check ready", { exact: true }),
    ).toBeVisible();
    await main.getByLabel("Email", { exact: true }).fill(email);
    await main
      .getByRole("button", { name: "Send reset link" })
      .evaluate((element) => {
        (element as HTMLButtonElement).click();
        (element as HTMLButtonElement).click();
      });
    await expect(
      main.getByRole("heading", { name: "Check your email" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expect
      .poll(async () => (await matchingMessages(mail, email)).length)
      .toBe(1);
    const [message] = await matchingMessages(mail, email);
    await followLocalRecovery(page, mail, message, api);
    await expect(
      main.locator('form[method="post"][data-hydrated="true"]'),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    const password = main.getByLabel("New password", { exact: true });
    const confirm = main.getByLabel("Confirm new password", { exact: true });
    await password.fill(localTestPassword());
    await confirm.fill("Mismatched-example-8");
    const submit = main.getByRole("button", { name: "Set new password" });
    await submit.click();
    await expect(main.getByText(/Passwords don.t match/)).toBeVisible();
    await confirm.fill(localTestPassword());
    await submit.click();
    await expect.poll(() => new URL(page.url()).pathname).toBe("/login");
    expect(new URL(page.url()).searchParams.get("redirect")).toBe(
      "/certificates",
    );
    await page.goto("/certificates");
    await expect.poll(() => new URL(page.url()).pathname).toBe("/login");
    await loginWithEmail(page, email, "/certificates");
    await expect(
      main.getByRole("heading", { name: "Certificates", exact: true }),
    ).toBeVisible();
    await page.goto("/reset-password/fictional-link");
    await expect
      .poll(() => new URL(page.url()).pathname)
      .toBe("/account/security");
    expect((await matchingMessages(mail, email)).length).toBe(1);
  } finally {
    const [messages, account] = await Promise.allSettled([
      removeMessages(mail, email),
      admin.auth.admin.deleteUser(id),
    ]);
    expect
      .soft(
        messages.status === "fulfilled" && messages.value,
        "Remove the fictional recovery email",
      )
      .toBe(true);
    expect
      .soft(
        account.status === "fulfilled" && !account.value.error,
        "Remove the fictional recovery account",
      )
      .toBe(true);
  }
});

test("an expired link offers another request and a safe sign-in destination", async ({
  page,
}) => {
  await page.goto("/reset-password/expired-fixture?redirect=%2Fprojects");
  const main = page.getByRole("main");
  await main
    .getByLabel("New password", { exact: true })
    .fill(localTestPassword());
  await main
    .getByLabel("Confirm new password", { exact: true })
    .fill(localTestPassword());
  await main.getByRole("button", { name: "Set new password" }).click();
  await expect(main.getByRole("alert")).toContainText("new link");
  await expect(
    main.getByLabel("Confirm new password", { exact: true }),
  ).toHaveCount(0);
  await main.getByRole("link", { name: "Request a new link" }).click();
  await expect.poll(() => new URL(page.url()).pathname).toBe("/reset-password");
  expect(new URL(page.url()).searchParams.get("redirect")).toBe("/projects");
  await expect(main.getByLabel("Email", { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});
