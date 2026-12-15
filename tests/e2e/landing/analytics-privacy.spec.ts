import { execFileSync } from "node:child_process";
import { gunzipSync } from "node:zlib";
import { expect, test } from "@playwright/test";

const origin = "https://lets-assist.com";
const synthetic = "synthetic-private-marker";
type Event = {
  event: string;
  properties: Record<string, unknown>;
};

function decodeEvents(buffer: Buffer): Event[] {
  const raw = (buffer[0] === 31 ? gunzipSync(buffer) : buffer).toString();
  const body = raw.startsWith("data=")
    ? Buffer.from(new URLSearchParams(raw).get("data")!, "base64").toString()
    : raw;
  const parsed = JSON.parse(body);
  return Array.isArray(parsed) ? parsed : (parsed.batch ?? [parsed]);
}

test("the real SDK queues sanitized public pageviews across a private navigation", async ({
  browser,
}) => {
  const client = execFileSync(
    "bun",
    [
      "--no-env-file",
      "build",
      "tests/e2e/landing/analytics-client.fixture.ts",
      "--target=browser",
      "--format=iife",
      "--minify",
      "--define",
      'process.env.NODE_ENV="production"',
    ],
    { encoding: "utf8", maxBuffer: 2 * 1024 * 1024, timeout: 15000 },
  );
  const events: Event[] = [];
  const unexpected: string[] = [];
  const context = await browser.newContext({ serviceWorkers: "block" });
  try {
    // No DNS or provider access, even for a new SDK endpoint. The real host
    // is a string in the URL filter and must never receive a test request.
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === origin && request.resourceType() === "document") {
        return route.fulfill({
          contentType: "text/html",
          body: `<!doctype html><title>${synthetic}</title><body>${synthetic}@example.test</body>`,
        });
      }
      if (
        url.origin !== "https://telemetry.invalid" ||
        url.pathname !== "/e/" ||
        !["OPTIONS", "POST"].includes(request.method())
      ) {
        unexpected.push(request.method() + " " + url.origin + url.pathname);
        return route.abort();
      }
      if (request.method() === "POST") {
        const bytes = request.postDataBuffer();
        if (!bytes) throw new Error("An event body is required");
        events.push(...decodeEvents(bytes));
        expect([url.href, request.headers().referer].join(" ")).not.toContain(
          synthetic,
        );
      }
      return route.fulfill({
        status: 200,
        headers: {
          "access-control-allow-origin": origin,
          "access-control-allow-credentials": "true",
          "access-control-allow-methods": "OPTIONS,POST",
          "access-control-allow-headers": "content-type,authorization,phc-key",
        },
        json: { status: 1 },
      });
    });
    const page = await context.newPage();
    page.on("pageerror", (err) => unexpected.push(err.name));
    await page.goto(origin + "/help?token=" + synthetic);
    await page.addScriptTag({ content: client });
    const go = (url: string) =>
      page.evaluate((path) => history.pushState({}, "", path), url);
    const paths = () => events.map((event) => event.properties.$pathname);
    await expect.poll(paths).toEqual(["/help"]);
    await go("/dashboard?person=" + synthetic);
    await go("/profile/" + synthetic + "?q=private#private");
    await expect.poll(paths).toEqual(["/help", "/profile/[username]"]);
    expect(unexpected).toEqual([]);
    expect(events.map((event) => event.event)).toEqual([
      "$pageview",
      "$pageview",
    ]);
    expect(JSON.stringify(events)).not.toMatch(
      /synthetic-private-marker|dashboard|[?#]private|example\.test/u,
    );
    for (const event of events) {
      expect(event.properties.token).toBe("phc_synthetic_offline_browser");
      expect(event.properties.$current_url).toBe(
        origin + event.properties.$pathname,
      );
    }
  } finally {
    await context.close();
  }
});
