import { expect, test } from "@playwright/test";
import {
  CSF_ORGANIZATION_PATH,
  expectNoBrowserFailures,
  loginAs,
  openClassMembers,
  watchBrowserFailures,
} from "./helpers";

test("officers can reach class spreadsheet settings and the retired roster upload stays hidden", async ({
  page,
}) => {
  const failures = watchBrowserFailures(page);
  await loginAs(page, "admin", CSF_ORGANIZATION_PATH);
  await openClassMembers(page);

  // First prove that the officer's member controls have loaded. A blank or
  // unauthorized page must never satisfy a negative assertion by itself.
  await expect(
    page.getByRole("button", { name: "Add member", exact: true }),
  ).toBeVisible();
  const retiredUpload = page.getByRole("button", {
    name: "Import roster",
    exact: true,
  });
  await expect(retiredUpload).toHaveCount(0);
  await page
    .getByRole("navigation", { name: "Class workspace tabs" })
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Linked spreadsheet", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Import semester records from the class spreadsheet.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(retiredUpload).toHaveCount(0);
  expectNoBrowserFailures(failures);
});
