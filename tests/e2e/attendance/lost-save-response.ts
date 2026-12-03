import { expect, type Locator, type Page, type Route } from "@playwright/test";

// The local browser reaches the real action twice. Only the first reply is
// dropped, after the server has processed it. Hosted acceptance runs normally.
export async function saveWithReplyLoss(
  page: Page,
  save: Locator,
  hosted: boolean,
): Promise<string | undefined> {
  if (hosted) {
    await save.click();
    return;
  }

  const target = new URL(page.url());
  const routeMatches = (url: URL) =>
    url.origin === target.origin && url.pathname === target.pathname;
  const keys: string[] = [];
  let firstReplyDropped = false;
  const intercept = async (route: Route) => {
    const request = route.request();
    if (request.method() !== "POST" || !request.headers()["next-action"])
      return route.continue();
    const raw = request.postData() ?? "";
    if (!raw.includes('"idempotencyKey"')) return route.continue();
    const [input] = JSON.parse(raw);
    if (!input?.idempotencyKey || !Array.isArray(input.rowIds))
      return route.continue();

    keys.push(input.idempotencyKey);
    if (keys.length > 1) return route.continue();
    const response = await route.fetch({ maxRetries: 0 });
    expect(response.ok()).toBe(true);
    await response.body();
    firstReplyDropped = true;
    await route.abort("failed");
  };

  await page.route(routeMatches, intercept);
  try {
    await save.click();
    await expect.poll(() => firstReplyDropped).toBe(true);
    await page.reload();
    const recover = page.getByRole("button", { name: "Recover save" });
    await expect(recover).toBeVisible();
    await recover.click();
    await expect.poll(() => keys.length).toBe(2);
    expect(keys[1]).toBe(keys[0]);
    await expect(
      page.getByRole("region", { name: "Save recovery" }),
    ).toBeHidden();
    return keys[0];
  } finally {
    await page.unroute(routeMatches, intercept);
  }
}
