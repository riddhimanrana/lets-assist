import { expect, test, type Page } from "@playwright/test";
import { expectNoHorizontalOverflow } from "./helpers";
import { withLocalClub } from "./organization-fixture";

function shift(index: number, full = false) {
  return {
    id: "synthetic-" + index,
    title: "Creek cleanup " + index,
    description: "Help care for the creek.",
    event_type: "oneTime",
    verification_method: "manual",
    location: "Riverside Community Center",
    creator_id: "organizer",
    project_timezone: "America/Los_Angeles",
    schedule: {
      oneTime: {
        date: "2099-09-09",
        startTime: "10:00",
        endTime: "11:00",
        volunteers: 5,
      },
    },
    slots_filled: full ? 5 : 4,
    status: "upcoming",
    visibility: "public",
    workflow_status: "published",
    require_login: false,
    pause_signups: false,
  };
}

async function simulatePages(page: Page, full: boolean) {
  const requests: number[] = [];
  let failed = false;
  await page.route("**/api/projects?*", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.has("search")) return route.fulfill({ json: [] });
    const offset = Number(params.get("offset"));
    requests.push(offset);
    if (!offset)
      return route.fulfill({
        json: Array.from({ length: 20 }, (_, i) => shift(i, full)),
      });
    if (!failed) {
      failed = true;
      return route.fulfill({
        status: 503,
        json: { error: "Temporarily unavailable" },
      });
    }
    return route.fulfill({ json: [shift(19, full), shift(20)] });
  });
  await page.goto("/projects");
  return requests;
}

test("a full page still leads to open projects, and typing keeps focus on a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const requests = await simulatePages(page, true);
  const load = page.getByRole("button", { name: "Load more projects" });
  await expect(load).toBeVisible();
  await expect(
    page.getByText("No projects in your feed right now"),
  ).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await load.click();
  const retry = page.getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible();
  expect(requests).toEqual([0, 20]);
  await retry.click();
  await expect(
    page.getByText("Creek cleanup 20", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Creek cleanup 19", { exact: true })).toHaveCount(
    0,
  );
  await expectNoHorizontalOverflow(page);

  const dates = page.getByRole("button", { name: "Next 7 days" });
  await dates.focus();
  await page.keyboard.press("Space");
  await expect(dates).toHaveAttribute("aria-pressed", "true");
  const reset = page.getByRole("button", {
    name: "Clear all filters",
    exact: true,
  });
  await expect(reset).toBeVisible();
  await reset.click();
  await expect(
    page.getByText("Creek cleanup 20", { exact: true }),
  ).toBeVisible();
  const field = page.getByRole("searchbox", { name: "Search projects" });
  await field.fill("Bike drive");
  await expect(page.getByText("No projects match your filters")).toBeVisible();
  await expect(field).toBeFocused();
  await reset.click();
  await expect(field).toHaveValue("");
  await expect(load).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect(requests).toEqual([0, 20, 20, 0]);
});

test("an interrupted append keeps the previous cards and the map shares their query", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const requests = await simulatePages(page, false);
  const last = page.getByText("Creek cleanup 19", { exact: true });
  await expect(last).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const retry = page.getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible();
  await expect(last).toBeVisible();
  expect(requests).toEqual([0, 20]);
  await retry.click();
  await expect(
    page.getByText("Creek cleanup 20", { exact: true }),
  ).toBeVisible();
  await expect(last).toHaveCount(1);
  await expect(
    page.getByText("21 open projects", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Map view" }).click();
  await page
    .getByRole("button", { name: /view as list|see all in list view/i })
    .click();
  await expect(page.getByRole("button", { name: "List view" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(last).toHaveCount(1);
  expect(requests).toEqual([0, 20, 20]);
  await page.reload();
  await expect(page.getByRole("button", { name: "List view" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("button", { name: "Table view" }).click();
  await expect(last).toBeVisible();
  await page.setViewportSize({ width: 375, height: 780 });
  await expectNoHorizontalOverflow(page);
});

test("public project search finds locations and organization handles within the visitor's scope", async ({
  page,
}) => {
  await withLocalClub(async ({ path, projectIds }) => {
    await page.goto("/projects");
    const field = page.getByRole("searchbox", { name: "Search projects" });
    const feed = page.locator('[data-tour-id="home-project-list"]');
    for (const term of [
      "@" + path.split("/").at(-1),
      "Riverside Community Center",
    ]) {
      const response = page.waitForResponse((r) => {
        const url = new URL(r.url());
        return (
          url.pathname === "/api/projects" &&
          url.searchParams.get("search") === term
        );
      });
      await field.fill(term);
      const result = await response;
      expect(result.status()).toBe(200);
      const rows = (await result.json()) as Record<string, unknown>[];
      const own = rows.filter((row) => projectIds.includes(String(row.id)));
      expect(own.map((row) => row.id)).toEqual([projectIds[0]]);
      for (const key of [
        "signup_form_schema",
        "waiver_pdf_storage_path",
        "creator_calendar_event_id",
      ])
        expect(own[0]).not.toHaveProperty(key);
      await expect(
        feed.locator('a[href="/projects/' + projectIds[0] + '"]'),
      ).toBeVisible();
      await expect(feed.getByText("Unlisted supply pickup")).toHaveCount(0);
    }
  });
});
