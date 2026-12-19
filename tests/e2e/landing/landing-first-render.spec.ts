import { expect, test, type Locator } from "@playwright/test";

async function expectPainted(locator: Locator) {
  // Next's streaming response may retain a hidden copy until its inline
  // replacement script runs. Assert the single visible copy, then inspect
  // opacity too because Playwright visibility accepts opacity:0.
  locator = locator.filter({ visible: true });
  await expect(locator).toHaveCount(1);
  // Catches a zero-size box, which is what a scale(0) entrance leaves behind.
  await expect(locator).toBeVisible();
  // Playwright visibility alone accepts opacity:0. Check every ancestor too.
  expect(
    await locator.evaluate((element) => {
      for (
        let current: Element | null = element;
        current;
        current = current.parentElement
      ) {
        const style = getComputedStyle(current);
        if (
          Number(style.opacity) === 0 ||
          style.display === "none" ||
          style.visibility === "hidden"
        ) {
          return false;
        }
      }
      return true;
    }),
  ).toBe(true);
}

for (const width of [390, 1440]) {
  for (const mode of ["without-js", "before-hydration"] as const) {
    test(
      "landing paints substantive sections " + mode + " at " + width + "px",
      async ({ browser, baseURL }, testInfo) => {
        if (!baseURL) {
          throw new Error(
            "Set LANDING_TEST_BASE_URL to an already-running public app.",
          );
        }
        const origin = new URL(baseURL).origin;
        const context = await browser.newContext({
          javaScriptEnabled: mode !== "without-js",
          viewport: { width, height: 900 },
          reducedMotion: "reduce",
        });
        try {
          // Blocking every script file holds the page at its server markup:
          // inline scripts still run, but nothing hydrates.
          await context.route("**/*", (route) => {
            const request = route.request();
            const url = new URL(request.url());
            if (
              request.resourceType() === "script" ||
              (url.origin !== origin &&
                !["data:", "blob:"].includes(url.protocol))
            ) {
              return route.abort();
            }
            return route.continue();
          });
          const page = await context.newPage();
          await page.goto(new URL("/#journey", baseURL).href, {
            waitUntil: "domcontentloaded",
          });

          for (const [id, name] of [
            ["comparison", "Compare volunteer tools"],
            ["journey", "From sign-up to certificate"],
            ["org-tooling", "Your organization dashboard"],
          ]) {
            await expectPainted(
              page
                .locator("#" + id)
                .getByRole("heading", { name, exact: true }),
            );
          }

          for (const [label, href] of [
            ["Find a volunteer project", "/projects"],
            ["Explore the organizer dashboard", "#org-tooling"],
            ["See how volunteering works", "#journey"],
          ]) {
            const link = page
              .getByRole("main")
              .getByRole("link", { name: label, exact: true });
            await expectPainted(link);
            await expect(link).toHaveAttribute("href", href);
          }

          const comparison = page.locator("#comparison");
          await expectPainted(
            comparison.getByText("QR check-in and check-out", { exact: true }),
          );
          await expectPainted(
            comparison.getByText("Explore opportunities", { exact: true }),
          );

          const journey = page.locator("#journey");
          await expectPainted(
            journey.getByText("Bellingham Square Park Cleanup", {
              exact: true,
            }),
          );
          for (const label of [
            "Browse feed",
            "Sign up & confirm",
            "QR check-in/out",
            "Track progress",
            "Get a certificate",
          ]) {
            await expectPainted(journey.getByText(label, { exact: true }));
          }

          const organization = page.locator("#org-tooling");
          for (const copy of [
            "Plan your projects",
            "Reach volunteers",
            "Report on service",
            "Manage your organization",
            "Interactive organization demo",
          ]) {
            await expectPainted(organization.getByText(copy, { exact: true }));
          }
          const createProject = organization.getByRole("link", {
            name: "Set up an organization",
            exact: true,
          });
          await expectPainted(createProject);
          await expect(createProject).toHaveAttribute(
            "href",
            "/organization/create",
          );

          expect(
            await page.evaluate(() => document.documentElement.scrollWidth),
          ).toBeLessThanOrEqual(width);
          await page.screenshot({
            path: testInfo.outputPath("landing-" + mode + "-" + width + ".png"),
            fullPage: true,
          });
        } finally {
          await context.close();
        }
      },
    );
  }
}

for (const width of [390, 1440]) {
  test(
    "landing demos remain keyboard operable after hydration at " + width + "px",
    async ({ browser, baseURL }) => {
      if (!baseURL) {
        throw new Error(
          "Set LANDING_TEST_BASE_URL to an already-running public app.",
        );
      }
      const origin = new URL(baseURL).origin;
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        reducedMotion: "reduce",
      });
      const pageErrors: string[] = [];
      try {
        await context.route("**/*", (route) => {
          const url = new URL(route.request().url());
          return url.origin !== origin &&
            !["data:", "blob:"].includes(url.protocol)
            ? route.abort()
            : route.continue();
        });
        const page = await context.newPage();
        page.on("pageerror", (error) => pageErrors.push(error.message));
        await page.goto(baseURL, { waitUntil: "domcontentloaded" });

        // This readiness flag belongs to the client-only mock. It proves
        // the client shell has mounted before testing hydrated interactions.
        const organization = page.locator("#org-tooling");
        await expect(
          organization.locator("[data-organization-tabs-hydrated]"),
        ).toHaveAttribute("data-organization-tabs-hydrated", "true");

        const journey = page.locator("#journey");
        const certificateStep = journey.getByRole("button", {
          name: /^Get a certificate/,
        });
        const browseStep = journey.getByRole("button", {
          name: /^Browse feed/,
        });
        await browseStep.focus();
        await page.keyboard.press("Enter");
        await expect(browseStep).toHaveAttribute("aria-pressed", "true");
        await expect(certificateStep).toHaveAttribute("aria-pressed", "false");
        await certificateStep.focus();
        await page.keyboard.press("Enter");
        await expect(certificateStep).toHaveAttribute("aria-pressed", "true");
        await expect(
          journey.getByText("Example Volunteer", { exact: true }),
        ).toBeVisible();

        const comparison = page.locator("#comparison");
        const expand = comparison.getByRole("button", {
          name: "Show all 10 features",
        });
        await expand.focus();
        await page.keyboard.press("Enter");
        const collapse = comparison.getByRole("button", {
          name: "Show fewer features",
        });
        await expect(collapse).toBeFocused();
        await expect(collapse).toHaveAttribute("aria-expanded", "true");
        await expect(comparison.locator("tbody tr")).toHaveCount(10);
        for (const label of [
          "Paid calendar feeds",
          "Online waiver forms",
          "Multiple dates and shifts",
        ]) {
          await expect(
            comparison.getByText(label, { exact: true }),
          ).toBeVisible();
        }
        expect(
          await comparison.evaluate(
            (section) => section.scrollWidth <= section.clientWidth,
          ),
        ).toBe(true);
        await page.keyboard.press("Enter");
        await expect(expand).toBeFocused();
        await expect(expand).toHaveAttribute("aria-expanded", "false");
        await expect(comparison.locator("tbody tr")).toHaveCount(6);

        if (width < 640) {
          const switcher = organization.getByRole("button", {
            name: "Dashboard, change section",
          });
          await switcher.focus();
          await page.keyboard.press("Enter");
          await page
            .getByRole("menuitem", { name: "Dashboard", exact: true })
            .focus();
          await page.keyboard.press("Enter");
          await expect(
            organization.getByRole("button", {
              name: "Dashboard, change section",
            }),
          ).toBeVisible();
        } else {
          const reports = organization.getByRole("tab", {
            name: "Dashboard",
            exact: true,
          });
          await reports.focus();
          await page.keyboard.press("Enter");
          await expect(reports).toHaveAttribute("aria-selected", "true");
        }
        await expect(
          page.locator("#org-tooling").getByRole("tabpanel"),
        ).toBeVisible();
        for (const [label, example] of [
          ["Project waivers", "Digital signature required"],
          ["Google sync", "Shared project calendar"],
          ["Plugins", "Example installation"],
          ["Email outreach", "24 recipients"],
          ["Activity report", "Completed projects"],
        ]) {
          const sectionButton = organization.getByRole("button", {
            name: label,
            exact: true,
          });
          await sectionButton.focus();
          await page.keyboard.press("Enter");
          await expect(sectionButton).toHaveAttribute("aria-pressed", "true");
          await expect(
            organization
              .getByRole("definition")
              .or(organization.getByRole("term"))
              .filter({ hasText: example }),
          ).toBeVisible();
        }
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    },
  );
}

const TESTIMONIALS_LABEL =
  "Feedback from teachers, advisors and community groups";

for (const width of [390, 1440]) {
  test(
    "landing static sections are in the first response at " + width + "px",
    async ({ browser, baseURL }) => {
      if (!baseURL) {
        throw new Error(
          "Set LANDING_TEST_BASE_URL to an already-running public app.",
        );
      }
      const context = await browser.newContext({
        javaScriptEnabled: false,
        viewport: { width, height: 900 },
        reducedMotion: "reduce",
      });
      try {
        const page = await context.newPage();
        await page.goto(baseURL, { waitUntil: "domcontentloaded" });

        await expectPainted(
          page.locator("#check-in").getByRole("heading", {
            name: "Ways to take attendance",
            exact: true,
          }),
        );
        const testimonials = page.getByRole("region", {
          name: TESTIMONIALS_LABEL,
          exact: true,
        });
        await expectPainted(testimonials);
        await expect(testimonials.getByRole("article")).toHaveCount(12);
      } finally {
        await context.close();
      }
    },
  );

  test(
    "landing journey keeps a chosen step under normal motion at " +
      width +
      "px",
    async ({ browser, baseURL }) => {
      if (!baseURL) {
        throw new Error(
          "Set LANDING_TEST_BASE_URL to an already-running public app.",
        );
      }
      const origin = new URL(baseURL).origin;
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        reducedMotion: "no-preference",
      });
      try {
        await context.route("**/*", (route) => {
          const url = new URL(route.request().url());
          return url.origin !== origin &&
            !["data:", "blob:"].includes(url.protocol)
            ? route.abort()
            : route.continue();
        });
        const page = await context.newPage();
        await page.goto(baseURL, { waitUntil: "domcontentloaded" });
        await expect(
          page
            .locator("#org-tooling")
            .locator("[data-organization-tabs-hydrated]"),
        ).toHaveAttribute("data-organization-tabs-hydrated", "true");

        const journey = page.locator("#journey");
        const pills = journey.getByRole("button", {
          name: /^Show step \d of 5: /,
        });
        const cards = journey.getByRole("button", {
          name: /^(?:Browse feed|Sign up & confirm|QR check-in\/out|Track progress|Get a certificate)/,
        });
        await expect(pills).toHaveCount(5);
        await expect(cards).toHaveCount(5);

        // The certificate is initially selected and cycles to the feed once in view.
        await expect(pills.nth(4)).toHaveAttribute("aria-pressed", "true");
        await journey.scrollIntoViewIfNeeded();
        await expect(pills.nth(0)).toHaveAttribute("aria-pressed", "true", {
          timeout: 10_000,
        });

        // Choose the dashboard step from the keyboard. Its preview replaces
        // the previous one at once, whatever that one was doing.
        await pills.nth(3).focus();
        await page.keyboard.press("Enter");
        const expectDashboardSelected = async () => {
          await expect
            .poll(() =>
              pills.evaluateAll((elements) =>
                elements.map((element) => element.getAttribute("aria-pressed")),
              ),
            )
            .toEqual(["false", "false", "false", "true", "false"]);
          await expect(cards.nth(3)).toHaveAttribute("aria-pressed", "true");
          await expectPainted(
            journey.getByText("Semester trend", { exact: true }),
          );
          // Only the chosen preview is mounted. The feed and certificate
          // previews both name this project, and neither lingers.
          await expect(
            journey.getByText("Bellingham Square Park Cleanup", {
              exact: true,
            }),
          ).toHaveCount(0);
        };
        await expectDashboardSelected();

        // Longer than one 3s cycle. The choice and its preview stay put.
        await page.waitForTimeout(4_000);
        await expectDashboardSelected();
        await expect(pills.nth(3)).toBeFocused();
      } finally {
        await context.close();
      }
    },
  );

  test(
    "landing calls to action expose their destinations at " + width + "px",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await expect(
        page.locator("[data-organization-tabs-hydrated]"),
      ).toHaveAttribute("data-organization-tabs-hydrated", "true");

      const nav = page.getByRole("navigation", {
        name: "Primary",
        exact: true,
      });
      const mobile = width < 1024;
      if (mobile)
        await nav
          .getByRole("button", { name: "Open menu", exact: true })
          .click();
      const account = mobile
        ? page.getByRole("dialog", { name: "Menu", exact: true })
        : nav;
      for (const [name, href] of [
        ["Login", "/login"],
        ["Create account", "/signup"],
      ]) {
        const link = account.getByRole("link", { name, exact: true });
        await expect(link).toHaveAttribute("href", href);
        await link.focus();
        await expect(link).toBeFocused();
      }
      if (mobile) {
        await page.keyboard.press("Escape");
        await expect(account).toBeHidden();
      }
      const main = page.getByRole("main");
      for (const [name, href] of [
        ["Find a volunteer project", "/projects"],
        ["Explore the organizer dashboard", "#org-tooling"],
      ]) {
        const link = main.getByRole("link", { name, exact: true });
        await expect(link).toBeVisible();
        await expect(link).toHaveAttribute("href", href);
        await link.focus();
        await expect(link).toBeFocused();
        await expect(link.locator("..")).toHaveAttribute("tabindex", "-1");
      }
      const explore = main.getByRole("link", {
        name: "Explore the organizer dashboard",
        exact: true,
      });
      await explore.press("Enter");
      await expect(page).toHaveURL(/#org-tooling$/);
      await expect(
        main.getByRole("heading", { name: "Your organization dashboard" }),
      ).toBeInViewport();
      const signup = main
        .locator("#cta")
        .getByRole("link", { name: "Create a volunteer account" });
      await expect(signup).toBeVisible();
      await expect(signup).toHaveAttribute("href", "/signup");
    },
  );

  test(
    "landing accessibility fixes hold after hydration at " + width + "px",
    async ({ browser, baseURL }) => {
      if (!baseURL) {
        throw new Error(
          "Set LANDING_TEST_BASE_URL to an already-running public app.",
        );
      }
      const origin = new URL(baseURL).origin;
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        reducedMotion: "reduce",
      });
      const hydrationMessages: string[] = [];
      try {
        await context.route("**/*", (route) => {
          const url = new URL(route.request().url());
          return url.origin !== origin &&
            !["data:", "blob:"].includes(url.protocol)
            ? route.abort()
            : route.continue();
        });
        const page = await context.newPage();
        // A production build reports a mismatch as a minified React error.
        const hydrationPattern = /hydrat|React error #(?:418|423|425)/i;
        page.on("console", (message) => {
          if (hydrationPattern.test(message.text())) {
            hydrationMessages.push(message.text());
          }
        });
        page.on("pageerror", (error) => {
          if (hydrationPattern.test(error.message)) {
            hydrationMessages.push(error.message);
          }
        });
        await page.goto(baseURL, { waitUntil: "domcontentloaded" });
        await expect(
          page
            .locator("#org-tooling")
            .locator("[data-organization-tabs-hydrated]"),
        ).toHaveAttribute("data-organization-tabs-hydrated", "true");

        // The closing heading is read once and carries no aria-label.
        const closing = page.locator("#cta").getByRole("heading", {
          name: "Who will you help today?",
          exact: true,
        });
        await expect(closing).toHaveCount(1);
        await expect(closing.locator("[aria-label]")).toHaveCount(0);

        // Pagination pills: a real target of at least 24px, operable by key.
        const pills = page
          .locator("#journey")
          .getByRole("button", { name: /^Show step \d of 5: / });
        await expect(pills).toHaveCount(5);
        for (const pill of await pills.all()) {
          const box = await pill.boundingBox();
          expect(box?.width ?? 0).toBeGreaterThanOrEqual(24);
          expect(box?.height ?? 0).toBeGreaterThanOrEqual(24);
        }
        await pills.nth(2).focus();
        await page.keyboard.press("Enter");
        await expect(pills.nth(2)).toHaveAttribute("aria-pressed", "true");

        // The testimonial row takes focus and scrolls from the keyboard.
        const testimonials = page.getByRole("region", {
          name: TESTIMONIALS_LABEL,
          exact: true,
        });
        await testimonials.focus();
        await expect(testimonials).toBeFocused();
        await page.keyboard.press("ArrowRight");
        await expect
          .poll(() => testimonials.evaluate((element) => element.scrollLeft))
          .toBeGreaterThan(0);
        await page.keyboard.press("End");
        await expect
          .poll(() =>
            testimonials.evaluate(
              (element) =>
                element.scrollWidth - element.clientWidth - element.scrollLeft,
            ),
          )
          .toBeLessThanOrEqual(1);
        await page.keyboard.press("Home");
        await expect
          .poll(() => testimonials.evaluate((element) => element.scrollLeft))
          .toBe(0);
        await expect(
          testimonials.getByText("Minu Basu", { exact: true }),
        ).toHaveCount(1);

        // No ancestor fades the comparison labels the axe scan reported.
        const comparison = page.locator("#comparison");
        for (const label of [
          "signupgenius.com",
          "AD",
          "Volunteer Signup Sheet",
          "Illustrative mock",
        ]) {
          const node = comparison
            .getByText(label, { exact: true })
            .filter({ visible: true });
          await expect(node).toHaveCount(1);
          expect(
            await node.evaluate((element) => {
              let opacity = 1;
              for (
                let current: Element | null = element;
                current;
                current = current.parentElement
              ) {
                opacity *= Number(getComputedStyle(current).opacity);
              }
              return opacity;
            }),
          ).toBe(1);
        }

        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
        expect(hydrationMessages).toEqual([]);
      } finally {
        await context.close();
      }
    },
  );
}
