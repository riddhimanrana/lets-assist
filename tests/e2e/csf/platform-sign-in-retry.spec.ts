import { expect, test } from "@playwright/test";

test("a cancelled sign-in can return to the invitation without provider instructions", async ({
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error("An isolated app is required.");
  await page.setViewportSize({ width: 320, height: 720 });
  const origin = new URL(baseURL).origin;
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
  const review =
    "/organization/join/staff?token=20000000-0000-4000-8000-000000000086&org=club";
  const privateText = "private-provider-message";
  const callback = new URL("/auth/callback", baseURL);
  callback.searchParams.set("error", "access_denied");
  callback.searchParams.set("redirectAfterAuth", review);
  callback.searchParams.set("error_description", privateText);
  callback.hash = "#error_description=" + privateText;
  await page.goto(callback.href);
  await expect(
    page.getByRole("heading", { name: "Couldn’t sign in" }),
  ).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/error");
  expect(page.url()).not.toContain(privateText);
  await expect(page.locator("main")).not.toContainText(privateText);
  const login = page.getByRole("link", { name: "Back to login" });
  await login.focus();
  await page.keyboard.press("Enter");
  await page.waitForURL((url) => url.pathname === "/login");
  expect(new URL(page.url()).searchParams.get("redirect")).toBe(review);
  await expect(
    page.getByRole("link", { name: "Forgot your password?" }),
  ).toHaveAttribute(
    "href",
    "/reset-password?" + new URLSearchParams({ redirect: review }),
  );

  for (const path of [
    "/?error=invalid&error_description=" + privateText.repeat(35),
    "/error?message=" +
      privateText +
      "&redirect=//other.test#error_description=" +
      privateText,
  ]) {
    await page.goto(new URL(path, baseURL).href);
    await expect(
      page.getByRole("link", { name: "Get account help" }),
    ).toBeVisible();
    await expect(login).toHaveAttribute("href", "/login");
    await expect(page.locator("main")).not.toContainText(privateText);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
  }
});
