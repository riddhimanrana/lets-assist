import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { getCsfIsolatedSupabaseEnv } from "../../../scripts/local-dev/dv-local-env.mjs";
import {
  expectNoBrowserFailures,
  expectNoHorizontalOverflow,
  loginWithEmail,
  watchBrowserFailures,
} from "./helpers";

async function reviewRequest(page: Page, email: string) {
  await page.getByRole("button", { name: "Contact us", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /organization/i });
  await dialog
    .getByLabel("Name *", { exact: true })
    .fill("Fictional Organizer");
  await dialog.getByLabel("Email *", { exact: true }).fill(email);
  await dialog
    .getByLabel("Organization *", { exact: true })
    .fill("Grove & Oak");
  await dialog.getByLabel(/What do you need help/).fill("Set up our calendar.");
  await dialog.getByLabel(/How did you hear/).fill("Another club");
  await dialog.getByRole("button", { name: "Review request" }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    "Choose a volunteer range",
  );
  await expect(dialog.getByRole("combobox")).toBeFocused();
  await dialog.getByRole("combobox").press("Enter");
  await page.getByRole("option", { name: "25 to 99" }).click();
  await dialog.getByRole("button", { name: "Review request" }).click();
  const review = page.getByRole("dialog", { name: "Review your request" });
  await expect(review.getByRole("heading")).toBeFocused();
  await expect(review.getByLabel("Request preview")).toHaveValue(
    /Another club/,
  );
  return review;
}

test("a guest can review, edit and copy the organization email on a phone", async ({
  page,
}) => {
  const failures = watchBrowserFailures(page);
  await page.setViewportSize({ width: 320, height: 690 });
  await page.goto("/contact");
  await expectNoHorizontalOverflow(page);
  await expect(page.getByRole("link", { name: "Report bug" })).toHaveAttribute(
    "href",
    "mailto:support@lets-assist.com?subject=Bug%20report",
  );
  await expect(
    page.getByRole("link", { name: "Suggest feature" }),
  ).toHaveAttribute(
    "href",
    "mailto:support@lets-assist.com?subject=Feature%20idea",
  );
  const review = await reviewRequest(page, "guest@example.test");
  await expect(review.getByText(/Nothing has been sent/)).toBeVisible();
  const link = await review
    .getByRole("link", { name: "Open email app" })
    .getAttribute("href");
  const url = new URL(link!);
  expect(url.protocol).toBe("mailto:");
  expect(url.pathname).toBe("contact@lets-assist.com");
  expect(url.searchParams.get("body")).toContain("Grove & Oak");
  expect(url.searchParams.get("body")).toContain("Another club");
  await review.getByRole("button", { name: "Edit details" }).click();
  await expect(page.getByLabel(/How did you hear/)).toHaveValue("Another club");
  await page.getByLabel(/What do you need help/).fill("Updated calendar");
  await page.getByRole("button", { name: "Review request" }).click();
  await expect(review.getByLabel("Request preview")).toHaveValue(
    /Updated calendar/,
  );
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", { value: undefined }),
  );
  await review.getByRole("button", { name: "Copy request" }).click();
  await expect(review.getByRole("status")).toHaveText(/Copy the selected text/);
  expect(
    await review.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");
  await expect(review).toBeHidden();
  const trigger = page.getByRole("button", { name: "Contact us", exact: true });
  await trigger.hover();
  await trigger.focus();
  await page.keyboard.press("Tab");
  const paths = trigger.locator("svg path");
  await expect(paths).toHaveCount(2);
  for (const path of await paths.all())
    await expect(path).toHaveAttribute("d", /^[Mm]/);
  expectNoBrowserFailures(failures);
});

test("a signed-in organization request survives a lost response exactly once", async ({
  page,
}) => {
  const { url, serviceRoleKey } = getCsfIsolatedSupabaseEnv();
  const admin = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const email = "request." + randomUUID() + "@example.test";
  await loginWithEmail(page, "platform.admin@local.test", "/contact");
  const review = await reviewRequest(page, email);
  const submit = review.getByRole("button", { name: "Submit request" });
  let lost = false;
  await page.route("**/rest/v1/feedback*", async (route) => {
    if (lost || route.request().method() !== "POST") return route.continue();
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    lost = true;
    await route.abort("failed");
  });
  try {
    await submit.click();
    await expect(review.getByRole("alert")).toContainText("couldn't confirm");
    expect(lost).toBe(true);
    await submit.click();
    await expect(
      page.getByRole("heading", { name: "Request received" }),
    ).toBeVisible();
    const { data, error } = await admin
      .from("feedback")
      .select("title,feedback,email,section,purpose,metadata,user_id")
      .eq("email", email);
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
    expect(data![0]).toMatchObject({
      title: "Organization setup request",
      email,
      section: "other",
      purpose: "general",
      metadata: null,
    });
    expect(data![0].user_id).toBeTruthy();
    expect(data![0].feedback).toContain("Monthly volunteers: 25 to 99");
    expect(data![0].feedback).toContain("Another club");
  } finally {
    await admin.from("feedback").delete().eq("email", email);
  }
});

test("an expired link gives safe recovery options on a narrow screen", async ({
  page,
}) => {
  const failures = watchBrowserFailures(page);
  await page.setViewportSize({ width: 320, height: 690 });
  await page.goto(
    "/?error=access_denied&error_code=otp_expired&error_description=internal-fixture-message",
  );
  const main = page.getByRole("main");
  await expect(
    main.getByRole("heading", { level: 1, name: "Email verification error" }),
  ).toBeVisible();
  await expect(main).not.toContainText("internal-fixture-message");
  await expect(
    main.getByRole("link", { name: "Back to login" }),
  ).toHaveAttribute("href", "/login");
  await expectNoHorizontalOverflow(page);
  await main.getByRole("link", { name: "Contact support" }).click();
  await expect(page).toHaveURL(/\/contact$/);
  await expect(
    page.getByRole("button", { name: "Contact us", exact: true }),
  ).toBeEnabled();
  expectNoBrowserFailures(failures);
});
