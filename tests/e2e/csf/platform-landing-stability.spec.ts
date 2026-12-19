import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, test } from "@playwright/test";
import { getCsfIsolatedSupabaseEnv } from "../../../scripts/local-dev/dv-local-env.mjs";
import { readAxeRows } from "../../../scripts/local-dev/layout-audit/axe-color-diagnostics.mjs";

// Every section LandingLazySections renders, in order. The source contract in
// app/(landing)/_components/landing-sections-contract.test.ts keeps this list
// equal to the rendered sections.
const sections = [
  "org-tooling",
  "check-in",
  "journey",
  "comparison",
  "testimonials",
  "cta",
];
const axeSource = readFileSync(
  createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  "utf8",
);

for (const width of [320, 390, 414]) {
  test(`public landing keeps its sections and page height at ${width}px`, async ({
    browser,
    baseURL,
  }, testInfo) => {
    if (!baseURL) throw new Error("An owned isolated app is required.");
    const local = getCsfIsolatedSupabaseEnv();
    const origins = new Set([
      new URL(baseURL).origin,
      new URL(local.url).origin,
    ]);
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      reducedMotion: "no-preference",
      colorScheme: "light",
      serviceWorkers: "block",
    });
    const faults = { page: 0, console: 0, refused: 0 };
    try {
      await context.route("**/*", async (route) => {
        const request = route.request();
        if (
          !origins.has(new URL(request.url()).origin) ||
          !["GET", "HEAD", "OPTIONS"].includes(request.method())
        ) {
          faults.refused++;
          return route.abort();
        }
        return route.continue();
      });
      const page = await context.newPage();
      page.on("pageerror", () => faults.page++);
      page.on("console", (message) => {
        if (message.type() === "error") faults.console++;
      });
      const response = await page.goto(`${baseURL}/?noRedirect=1`);
      expect(response?.status()).toBe(200);
      const retiredAward = /special recognition|congressional/i;
      expect(await response?.text()).not.toMatch(retiredAward);
      await expect(page.getByRole("main")).not.toContainText(retiredAward);
      await expect(
        page.getByRole("heading", {
          level: 1,
          name: "The modern way to do volunteering",
        }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", {
          name: "Find a volunteer project",
          exact: true,
        }),
      ).toHaveAttribute("href", "/projects");
      await expect(
        page.getByRole("link", {
          name: "Explore the organizer dashboard",
          exact: true,
        }),
      ).toHaveAttribute("href", "#org-tooling");
      expect(
        await page.evaluate(() => {
          const probe = document.createElement("span");
          probe.style.backgroundColor = "var(--primary)";
          document.body.append(probe);
          const color = getComputedStyle(probe).backgroundColor;
          probe.remove();
          return color;
        }),
      ).toBe("rgb(22, 163, 74)");
      await expect(
        page.getByText("Fictional interactive project", { exact: false }),
      ).toHaveCount(0);
      for (const id of sections) {
        const section = page.locator(`#${id}`);
        await section.scrollIntoViewIfNeeded();
        await expect(section).toBeVisible();
      }
      const organizationDemo = page.locator(
        "#org-tooling .relative.mx-auto.mt-12.w-full.max-w-6xl",
      );
      await organizationDemo.scrollIntoViewIfNeeded();
      await expect(organizationDemo).toBeVisible();
      await expect(organizationDemo).toHaveCSS("opacity", "1");
      await page.evaluate(async () => {
        await document.fonts.ready;
        window.scrollTo({ top: 0, left: 0, behavior: "instant" });
      });
      if (width === 390) {
        for (const path of [
          "/images/congressional-recognition-certificate.jpeg",
          "/logos/congressional-app-challenge-cropped.svg",
        ]) {
          const asset = await context.request.get(new URL(path, baseURL).href, {
            maxRedirects: 0,
          });
          expect(asset.status(), path).toBe(404);
        }
        await page.addScriptTag({ content: axeSource });
        const axeRows = (await page.evaluate(readAxeRows, {
          includeColorDetails: true,
        })) as { id: string }[];
        expect(axeRows.filter((row) => row.id === "color-contrast")).toEqual(
          [],
        );
      }
      const samples: Array<{
        height: number;
        overflow: boolean;
        sectionTops: number[];
      }> = [];
      for (let i = 0; i < 4; i++) {
        await page.waitForTimeout(250);
        samples.push(
          await page.evaluate(
            (ids) => ({
              height: document.documentElement.scrollHeight,
              overflow:
                document.documentElement.scrollWidth >
                document.documentElement.clientWidth + 1,
              sectionTops: ids.map((id) => {
                const element = document.getElementById(id);
                if (!element)
                  throw new Error("Reviewed landing section missing.");
                return Math.round(
                  element.getBoundingClientRect().top + scrollY,
                );
              }),
            }),
            sections,
          ),
        );
      }
      await testInfo.attach("landing-layout-dimensions", {
        contentType: "application/json",
        body: JSON.stringify({ width, samples, faults }),
      });
      expect(samples.every((sample) => sample.height > 900)).toBe(true);
      expect(new Set(samples.map((sample) => sample.height)).size).toBe(1);
      for (const sample of samples) {
        expect(sample.overflow).toBe(false);
        expect(sample.sectionTops).toEqual(
          [...sample.sectionTops].sort((a, b) => a - b),
        );
        expect(new Set(sample.sectionTops).size).toBe(sections.length);
      }
      expect(faults).toEqual({ page: 0, console: 0, refused: 0 });
    } finally {
      await context.close();
    }
  });
}
