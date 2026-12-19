import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

import { inspectCsfIsolatedWorkDir } from "../../../scripts/local-dev/dv-local-env.mjs";
import { loadCsfFeedFixture } from "./feed-fixtures";
import { expectNoHorizontalOverflow } from "./helpers";
import { withLocalClub } from "./organization-fixture";

// Only the fictional mailbox for this test, never the message contents in logs.
async function confirmationFor(recipient: string, app: URL, exclude?: string) {
  const local = inspectCsfIsolatedWorkDir(process.env.CSF_ISOLATED_WORK_DIR);
  const origin = `http://127.0.0.1:${local.mailpitPort}`;
  const search = new URL("/api/v1/search", origin);
  search.searchParams.set("query", `to:${recipient}`);
  let messageId: string | undefined;
  await expect
    .poll(async () => {
      const response = await fetch(search);
      if (!response.ok) throw new Error("Could not search the local inbox.");
      const { messages } = (await response.json()) as {
        messages?: { ID?: string; id?: string }[];
      };
      messageId = messages
        ?.map((message) => message.ID ?? message.id)
        .find((id) => id && id !== exclude);
      return Boolean(messageId);
    })
    .toBe(true);
  const response = await fetch(
    new URL(`/api/v1/message/${encodeURIComponent(messageId!)}`, origin),
  );
  const message = (await response.json()) as { HTML?: string; html?: string };
  const link = (message.HTML ?? message.html ?? "").match(
    /https?:\/\/[^\s"'<>]*\/anonymous\/[a-f0-9-]+\/confirm\?token=[^\s"'<>]+/iu,
  )?.[0];
  if (!link) throw new Error("Missing confirmation link in local email.");
  const url = new URL(link);
  if (
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    url.port !== app.port ||
    url.protocol !== "http:"
  )
    throw new Error("Expected a loopback confirmation URL.");
  return { id: messageId, href: url.pathname + url.search };
}

test("a guest reviews their shift before confirming, including when mail previews the link", async ({
  page,
}) => {
  const { admin } = await loadCsfFeedFixture();
  const email = `guest-${randomUUID()}@local.test`;
  await page.setViewportSize({ width: 320, height: 760 });
  await page
    .context()
    .route("**/*", (route) =>
      ["127.0.0.1", "localhost", "[::1]"].includes(
        new URL(route.request().url()).hostname,
      )
        ? route.continue()
        : route.abort("blockedbyclient"),
    );
  await withLocalClub(async ({ projectIds: [projectId] }) => {
    const { error } = await admin
      .from("projects")
      .update({ require_login: false })
      .eq("id", projectId);
    expect(error).toBeNull();
    const statuses = async () => {
      const rows = await admin
        .from("project_signups")
        .select("status")
        .eq("project_id", projectId);
      expect(rows.error).toBeNull();
      return rows.data?.map(({ status }) => status);
    };
    await page.goto(`/projects/${projectId}`);
    await page
      .getByRole("button", { name: "Sign up", exact: true })
      .filter({ visible: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog", { name: "Quick sign up" });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Full name").fill("Alex Example");
    await dialog.getByLabel("Email", { exact: true }).fill(email);
    await dialog.getByRole("button", { name: "Sign up", exact: true }).click();
    await expect(
      page.getByRole("dialog", { name: "Check your email" }),
    ).toBeVisible();
    expect(await statuses()).toEqual(["pending"]);

    const first = await confirmationFor(email, new URL(page.url()));
    const preview = await page.request.get(first.href);
    expect(preview.ok()).toBe(true);
    expect(await statuses()).toEqual(["pending"]);
    const earlier = await page.context().newPage();
    await earlier.goto(first.href);
    const oldButton = earlier.getByRole("button", {
      name: "Confirm signup",
      exact: true,
    });
    await expect(oldButton).toBeVisible();
    await page
      .getByRole("button", { name: "Request another email", exact: true })
      .click();
    const resend = page.getByRole("dialog", {
      name: "Email confirmation pending",
    });
    await expect(resend).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await resend
      .getByRole("button", { name: "Resend email", exact: true })
      .click();
    await expect(resend).toBeHidden();
    const next = await confirmationFor(email, new URL(page.url()), first.id);
    expect(first.href === next.href).toBe(false);
    await oldButton.click();
    await expect(
      earlier.getByText(/link is missing, invalid or has been replaced/),
    ).toBeVisible();
    expect(await statuses()).toEqual(["pending"]);
    await earlier.close();
    await page.goto(next.href);
    const confirm = page.getByRole("button", {
      name: "Confirm signup",
      exact: true,
    });
    await expect(confirm).toBeVisible();
    await expect(
      page.getByText("Pantry restock", { exact: true }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    expect(await statuses()).toEqual(["pending"]);
    await confirm.focus();
    await page.keyboard.press("Enter");
    const details = page.getByRole("link", { name: "View signup details" });
    await expect(details).toBeVisible();
    expect(await statuses()).toEqual(["approved"]);
    await page.reload();
    await expect(details).toBeVisible();
    await expect(confirm).toHaveCount(0);
    await details.click();
    await expect(
      page.getByRole("heading", { name: "Volunteer profile" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    expect(await statuses()).toEqual(["approved"]);
  });
});
