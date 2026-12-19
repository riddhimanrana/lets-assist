import { expect, test, type Locator } from "@playwright/test";

async function activate(control: Locator) {
  await control.focus();
  await control.press("Enter");
}

for (const width of [320, 1280]) {
  test(`sample plugins are interactive and local at ${width}px`, async ({
    page,
    baseURL,
  }) => {
    if (!baseURL) throw Error("Landing checks need a running app.");
    const origin = new URL(baseURL).origin;
    await page.setViewportSize({ width, height: 790 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const errors: string[] = [];
    const writes: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin && !["blob:", "data:"].includes(url.protocol))
        return route.abort();
      if (!["GET", "OPTIONS", "HEAD"].includes(request.method())) {
        writes.push(url.pathname);
        return route.abort();
      }
      return route.continue();
    });
    await page.goto(baseURL);
    const originalUrl = page.url();
    const demo = page.locator("#org-tooling");
    await expect(
      demo.locator("[data-organization-tabs-hydrated]"),
    ).toHaveAttribute("data-organization-tabs-hydrated", "true");
    const tab = (label: string) =>
      demo.getByRole("tab", { name: label, exact: true });
    const pick = async (label: string) => {
      if (width < 640) {
        await activate(demo.getByRole("button", { name: /, change section$/ }));
        await activate(
          page.getByRole("menuitem", { name: label, exact: true }),
        );
      } else await activate(tab(label));
    };
    await activate(demo.getByRole("button", { name: "Plugins", exact: true }));
    const setup = demo.getByRole("button", { name: "Try plugin setup" });
    await activate(setup);
    const dialog = page.getByRole("dialog", { name: "Plugin setup preview" });
    await expect(dialog).toContainText("fictional");
    await activate(
      dialog.getByRole("button", { name: "Review access", exact: true }),
    );
    await expect(
      dialog.getByText(/Identify a volunteer by name/),
    ).toContainText("personal data");
    await activate(dialog.getByRole("button", { name: "Add to demo" }));
    await expect(dialog.getByRole("status")).toContainText(
      "Volunteer orientation is ready",
    );
    await activate(dialog.getByRole("button", { name: "Review update" }));
    await activate(dialog.getByRole("button", { name: "Apply sample update" }));
    await expect(dialog.getByRole("status")).toContainText("Sample updated");
    const permit = dialog.getByRole("region", { name: "City API Sync" });
    await activate(permit.getByRole("button", { name: "Pause in demo" }));
    await expect(permit.getByText("Paused", { exact: true })).toBeVisible();
    await activate(permit.getByRole("button", { name: "Enable in demo" }));
    expect(
      await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
    ).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    await expect(setup).toBeFocused();
    await pick("Volunteer orientation");
    const first = demo.getByRole("checkbox", {
      name: "Introduce the coordinator",
    });
    await first.focus();
    await first.press("Space");
    await expect(demo.getByText("1 of 3 steps complete")).toBeVisible();
    await pick("City API Sync");
    await expect(demo.getByText(/30 minutes before the permit/)).toBeVisible();
    await activate(demo.getByRole("button", { name: "Start draft at 10 AM" }));
    await expect(demo.getByText(/fits inside the permit/)).toBeVisible();
    await pick("Dashboard");
    await activate(demo.getByRole("button", { name: "Plugins", exact: true }));
    await expect(
      demo.getByText("Updated in demo", { exact: true }),
    ).toBeVisible();
    await activate(setup);
    await activate(
      dialog.getByRole("button", { name: "Reset sample plugins" }),
    );
    await page.keyboard.press("Escape");
    await expect(
      demo.getByText("Available to try", { exact: true }),
    ).toBeVisible();
    if (width >= 640) await expect(tab("Volunteer orientation")).toHaveCount(0);
    await activate(
      demo.getByRole("button", { name: "Activity report", exact: true }),
    );
    const activity = demo.getByRole("region", {
      name: "Example organization dashboard",
    });
    const event = activity.getByRole("listitem").getByRole("button").first();
    await activate(event);
    const preview = page.getByRole("dialog");
    await expect(preview).toContainText("Volunteers who attended");
    await expect(preview).toContainText("Verified hours");
    await page.keyboard.press("Escape");
    await expect(preview).not.toBeVisible();
    await pick("Overview");
    await activate(
      demo.getByRole("button", { name: /City Park Tree Planting/ }),
    );
    await expect(preview).toContainText("Digital signature required");
    await page.keyboard.press("Escape");
    await activate(demo.getByRole("button", { name: "View all", exact: true }));
    const projects = demo.getByRole("tabpanel", {
      name: "Projects",
      exact: true,
    });
    await expect(projects).toBeFocused();
    await expect(
      projects.getByRole("searchbox", { name: "Search projects" }),
    ).toBeVisible();
    await activate(
      projects.getByRole("button", { name: /Community Meal Packing/ }),
    );
    await expect(preview).toContainText("20 volunteers");
    await page.keyboard.press("Escape");
    await expect(demo.locator('a[href^="/projects/#"]')).toHaveCount(0);
    expect(page.url()).toBe(originalUrl);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    expect(
      writes.filter((path) => /plugin|organization|signup/.test(path)),
    ).toEqual([]);
    expect(errors).toEqual([]);
  });
}
