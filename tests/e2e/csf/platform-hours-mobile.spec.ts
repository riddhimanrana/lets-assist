import { expect, test } from "@playwright/test";
import {
  expectNoBrowserFailures,
  loginAs,
  watchBrowserFailures,
} from "./helpers";

test.use({ viewport: { width: 375, height: 812 } });

test("the Hours roster stacks on a phone and keyboard focus keeps each row in view", async ({
  page,
}) => {
  const failures = watchBrowserFailures(page);
  await loginAs(
    page,
    "admin",
    "/projects/10000000-0000-4000-8000-000000000020/hours",
  );
  await expect(
    page.getByRole("heading", { name: "Volunteer hours", exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/Times are in Pacific \(PT\)\./)).toBeVisible();
  const editButton = { name: "Edit visits", exact: true };
  const rows = page
    .getByRole("list", { name: "Volunteers" })
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", editButton) });
  await expect(rows.first()).toBeVisible();

  for (const row of await rows.all()) {
    const edit = row.getByRole("button", editButton);
    await edit.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(edit).toBeFocused();

    const geometry = await row.evaluate((element) => {
      const section = element.closest("section[aria-labelledby]");
      const title = section?.querySelector("h2");
      const filter = section?.querySelector('[data-slot="segmented-control"]');
      const rowBox = element.getBoundingClientRect();
      const titleBox = title?.getBoundingClientRect();
      return {
        rowLeft: rowBox.left,
        rowRight: rowBox.right,
        rowWidth: element.clientWidth,
        rowContentWidth: element.scrollWidth,
        filterWidth: filter?.clientWidth,
        filterContentWidth: filter?.scrollWidth,
        titleLeft: titleBox?.left,
        titleRight: titleBox?.right,
        viewportWidth: innerWidth,
        documentWidth: document.documentElement.scrollWidth,
      };
    });
    // Rows stack instead of scrolling sideways, and every filter is reachable.
    expect(geometry.rowLeft).toBeGreaterThanOrEqual(0);
    expect(geometry.rowRight).toBeLessThanOrEqual(geometry.viewportWidth);
    expect(geometry.rowContentWidth).toBeLessThanOrEqual(geometry.rowWidth);
    expect(geometry.filterContentWidth).toBeLessThanOrEqual(
      geometry.filterWidth ?? 0,
    );
    expect(geometry.titleLeft).toBeGreaterThanOrEqual(0);
    expect(geometry.titleRight).toBeLessThanOrEqual(geometry.viewportWidth);
    expect(geometry.documentWidth).toBeLessThanOrEqual(geometry.viewportWidth);
  }
  expectNoBrowserFailures(failures);
});
