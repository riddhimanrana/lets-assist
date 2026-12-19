import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import {
  expectNoBrowserFailures,
  expectNoHorizontalOverflow,
  loginWithEmail,
  watchBrowserFailures,
} from "./helpers";
import { loadCsfFeedFixture, namedAdminId } from "./feed-fixtures";

const inbox = "/admin/feedback";
const admin = "platform.admin@local.test";
function queue(page: Page) {
  const main = page.getByRole("main");
  const list = main.getByRole("list", { name: "Feedback submissions" });
  const search = main.getByRole("searchbox", { name: "Search feedback" });
  return {
    main,
    list,
    search,
    rows: list.getByRole("button"),
    details: main.getByRole("heading", {
      name: "Feedback details",
      exact: true,
    }),
  };
}

test("feedback decisions are bound to the reviewed item across pages, edits and admin tabs", async ({
  page,
}) => {
  test.setTimeout(110000);
  const fixture = await loadCsfFeedFixture();
  const author = await namedAdminId(fixture);
  const prefix = "OakInbox-" + randomUUID().slice(0, 8);
  const marker = "sensitive-" + randomUUID();
  const rows = Array.from({ length: 27 }, (_, i) => ({
    id: randomUUID(),
    user_id: author,
    section: "idea",
    title: `${prefix} response-${100 + i}`,
    email: "fictional@local.test",
    feedback: i === 0 ? "Longword".repeat(180) : "Add a link to this form",
    created_at: new Date(
      Date.UTC(2026, 0, 10, 11, 30) - i * 60000,
    ).toISOString(),
    metadata: { adminModeration: { status: "approved", notes: marker } },
    page_path: `/reset-password/${marker}`,
  }));
  const db = fixture.admin;
  const { error } = await db.from("feedback").insert(rows);
  if (error) throw Error("Could not create local inbox fixtures.");
  const failures = watchBrowserFailures(page);
  const other = await page.context().newPage();
  const secondFailures = watchBrowserFailures(other);
  const first = queue(page),
    second = queue(other);
  try {
    await page.setViewportSize({ width: 320, height: 750 });
    await loginWithEmail(page, admin, inbox);
    await first.search.fill(prefix);
    await expect(first.main.getByText("1–25 of 27 submissions")).toBeVisible();
    await expect(first.rows).toHaveCount(25);
    await expect(first.rows.first()).toContainText("Pending");
    expect(await page.content()).not.toContain(marker);
    await expectNoHorizontalOverflow(page);
    await first.main
      .getByRole("button", { name: "Next page", exact: true })
      .click();
    await expect(first.main.getByText("26–27 of 27 submissions")).toBeVisible();
    await expect(first.rows).toHaveCount(2);
    await first.rows.first().focus();
    await page.keyboard.press("j");
    await expect(first.rows.last()).toBeFocused();
    await expect(first.rows.last()).toHaveAttribute("aria-current", "true");
    await page.keyboard.press("Control+f");
    await expect(first.rows.last()).toContainText("Pending");
    await first.rows.last().click();
    await expect(first.details).toBeFocused();

    const target = rows.at(-1)!;
    await other.goto(inbox);
    await second.search.fill(target.title);
    await expect(second.main.getByText("1–1 of 1 submissions")).toBeVisible();
    await second.rows.first().click();
    await second.main
      .getByRole("button", { name: "Remove", exact: true })
      .click();
    const dialog = other.getByRole("alertdialog");
    await expect(dialog).toContainText(target.title);
    await other.keyboard.press("a");
    await expect(dialog).toBeVisible();
    await first.details.focus();
    await page.keyboard.press("f");
    await expect(first.rows.last()).toContainText("Flagged");
    await dialog.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(second.main.getByText(/This feedback changed/)).toBeVisible();
    await expect(second.rows.first()).toContainText("Flagged");
    const edited = "Revised fictional request";
    const update = await db
      .from("feedback")
      .update({ feedback: edited })
      .eq("id", target.id)
      .eq("user_id", author);
    expect(update.error).toBeNull();
    await first.main
      .getByRole("button", { name: "Approve + next", exact: true })
      .click();
    await expect(first.main.getByText(/This feedback changed/)).toBeVisible();
    await expect(first.rows.last()).toContainText(edited);
    await expect(first.rows.last()).toContainText("Pending");
    await first.search.fill(target.title);
    await expect(first.rows).toHaveCount(1);
    await first.main
      .getByRole("button", { name: "Approve + next", exact: true })
      .click();
    await expect(first.rows.first()).toContainText("Approved");
    await first.main
      .getByRole("button", { name: "Reopen", exact: true })
      .click();
    await expect(first.rows.first()).toContainText("Pending");
    await expectNoHorizontalOverflow(page);
    await first.main
      .getByRole("button", { name: "Remove", exact: true })
      .click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Remove", exact: true })
      .click();
    await expect(
      first.main.getByText("No matching feedback", { exact: true }),
    ).toBeVisible();
    const remaining = await db
      .from("feedback")
      .select("id")
      .eq("id", target.id);
    expect(remaining.error).toBeNull();
    expect(remaining.data).toEqual([]);
    expectNoBrowserFailures(failures);
    expectNoBrowserFailures(secondFailures);
  } finally {
    await other.close();
    const cleanup = await db
      .from("feedback")
      .delete()
      .eq("user_id", author)
      .in(
        "id",
        rows.map((row) => row.id),
      );
    expect(cleanup.error, "Remove local inbox fixtures").toBeNull();
  }
});
