import { expect, test } from "@playwright/test";
import {
  CSF_ORGANIZATION_PATH,
  expectNoHorizontalOverflow,
  loginAs,
} from "./helpers";
import { withLocalClub } from "./organization-fixture";

test("a club organizer manages the right group on desktop and phone, while visitors only see public projects", async ({
  page,
}) => {
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.name));
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      /hydration error|cannot be a descendant|cannot contain a nested/i.test(
        message.text(),
      )
    )
      failures.push("Invalid member or project markup");
  });
  await withLocalClub(async ({ id, path, projectIds }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const hydrated = page.locator('[data-organization-tabs-hydrated="true"]');
    const main = page.getByRole("main");
    const pantry = main.getByRole("link", { name: /^Pantry restock/ });
    await loginAs(page, "admin", path);
    await expect(hydrated).toBeVisible();
    const createProject = main.getByRole("link", {
      name: "New project",
      exact: true,
    });
    await expect(createProject).toHaveAttribute(
      "href",
      "/projects/create?org=" + id,
    );
    await createProject.focus();
    await expect(createProject).toBeFocused();
    const shortcuts = page.getByRole("navigation", { name: "Organizer tools" });
    await expect(
      shortcuts.getByRole("link", { name: "Manage plugins" }),
    ).toHaveAttribute("href", path + "/settings?section=plugins");
    await expect(
      shortcuts.getByRole("link", { name: "Invite teammates" }),
    ).toHaveAttribute("href", path + "/settings?section=invitations");
    await page.getByRole("button", { name: "Show setup steps" }).click();
    await expect(
      page.getByRole("link", { name: /Invite your team/ }),
    ).toHaveAttribute("href", path + "/settings?section=invitations");
    await expect(
      page.getByRole("link", { name: /Create your first project/ }),
    ).toHaveAttribute("href", "/projects/create?org=" + id);
    const hide = page.getByRole("button", { name: "Hide the setup checklist" });
    await hide.click();
    await expect(hide).toBeHidden();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(hide).toBeVisible();

    await page.getByRole("tab", { name: "Projects", exact: true }).click();
    const search = page.getByLabel("Search projects", { exact: true });
    await expect(search).toBeVisible();
    await expect(pantry).toHaveAttribute("href", "/projects/" + projectIds[0]);
    await expect(
      main.getByRole("link", { name: "Attendance for Pantry restock" }),
    ).toHaveAttribute("href", "/projects/" + projectIds[0] + "/attendance");
    await search.fill("welcome");
    await expect(pantry).toBeHidden();
    await expect(
      main.getByText("Member welcome table", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(pantry).toBeVisible();
    await page.setViewportSize({ width: 375, height: 812 });
    await expectNoHorizontalOverflow(page);
    await main.getByRole("button", { name: "Export hours" }).click();
    await expect(
      page.getByRole("dialog", { name: "Export volunteer hours" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.keyboard.press("Escape");
    await page.getByTestId("organization-section-switcher").click();
    await page.getByRole("menuitem", { name: "Members", exact: true }).click();
    const members = main.getByRole("list", { name: "Members" });
    await expect(members).toBeVisible();
    await expect(
      members.getByRole("button", { name: /View hours for/ }),
    ).toBeVisible();
    const filters = main.getByRole("button", { name: "Filters" });
    await expect(filters).toHaveAttribute("aria-expanded", "false");
    await filters.press("Enter");
    await expect(
      main.getByRole("button", { name: "Export hours" }),
    ).toBeEnabled();
    await expectNoHorizontalOverflow(page);
    await filters.click();
    await page.getByRole("button", { name: "Sort members" }).click();
    await page.getByRole("menuitem", { name: /Hours/ }).click();
    await expect(
      main.getByText(/Hours · (Ascending|Descending)/),
    ).toBeVisible();
    await members.getByRole("button", { name: /View hours for/ }).click();
    await expect(
      page.getByText("Event participation", { exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");

    await page.goto(path + "/settings?section=plugins");
    await expect(
      main.getByText("No plugins available for this group", { exact: true }),
    ).toBeVisible();
    await expect(
      main.getByRole("button", { name: "Open plugin marketplace" }),
    ).toHaveCount(0);
    await expect(
      main.getByRole("link", { name: "Ask about a plugin" }),
    ).toHaveAttribute("href", /^mailto:/);
    await expectNoHorizontalOverflow(page);

    await page.goto("about:blank");
    await page.context().clearCookies();
    await page.goto(path + "?tab=projects");
    await expect(hydrated).toBeVisible();
    await expect(pantry).toBeVisible();
    await expect(
      main.getByText("Member welcome table", { exact: true }),
    ).toHaveCount(0);
    await expect(
      main.getByText("Unlisted supply pickup", { exact: true }),
    ).toHaveCount(0);
    await expect(
      main.getByRole("link", { name: /Attendance for/ }),
    ).toHaveCount(0);
    await expect(shortcuts).toHaveCount(0);
    await expect(
      main.getByRole("link", { name: /Plan an invitation for/ }),
    ).toHaveCount(0);
    await expect(
      main.getByRole("button", { name: "Open spots only" }),
    ).toHaveCount(0);
    await expect(
      main.getByRole("button", { name: "Export hours" }),
    ).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    expect(failures).toEqual([]);
  });
});

test("the installed plugin marketplace works with a phone keyboard and recovers from an empty search", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await loginAs(
    page,
    "admin",
    CSF_ORGANIZATION_PATH + "/settings?section=plugins",
  );
  const open = page.getByRole("button", { name: "Open plugin marketplace" });
  await expect(open).toBeEnabled();
  await open.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Plugin marketplace" });
  await expect(dialog).toBeVisible();
  await expectNoHorizontalOverflow(page);
  const search = dialog.getByRole("searchbox", { name: "Search plugins" });
  await search.fill("no such plugin in this test");
  await expect(dialog.getByText("No matching plugins")).toBeVisible();
  await dialog.getByRole("button", { name: "Clear filters" }).press("Enter");
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(
    dialog.getByRole("button", { name: "Configure", exact: true }),
  ).toHaveCount(0);
  await expect(
    dialog.getByRole("link", { name: "Email support about settings" }),
  ).toHaveAttribute("href", /^mailto:support@lets-assist\.com/);
  await dialog
    .getByText("Features and permissions", { exact: true })
    .first()
    .press("Enter");
  const access = dialog.getByText("Access requested", { exact: true }).first();
  const close = dialog.getByRole("button", { name: "Close", exact: true });
  await expect(access).toBeVisible();
  for (const size of [
    { width: 320, height: 825 },
    { width: 650, height: 320 },
  ]) {
    await page.setViewportSize(size);
    await access.scrollIntoViewIfNeeded();
    await expect(access).toBeInViewport();
    await expect(close).toBeInViewport({ ratio: 1 });
    await expectNoHorizontalOverflow(page);
  }
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
});
