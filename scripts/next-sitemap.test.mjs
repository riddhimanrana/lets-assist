import assert from "node:assert/strict";
import { test } from "node:test";
import config from "../next-sitemap.config.js";

const expectedPaths = [
  "/",
  "/acknowledgements",
  "/contact",
  "/faq",
  "/help",
  "/login",
  "/organization",
  "/privacy",
  "/projects",
  "/signup",
  "/terms",
];

test("sitemap additions contain only reviewed public entry points", async () => {
  const additions = await config.additionalPaths(config);
  const paths = additions.map(({ loc }) => loc);
  assert.deepEqual(paths, expectedPaths);
  assert.equal(new Set(paths).size, paths.length);

  const { disallow } = config.robotsTxtOptions.policies[0];
  for (const path of paths) {
    assert.ok(!disallow.some((prefix) => path.startsWith(prefix)), path);
  }
});

test("manifest routes cannot bypass the public sitemap allowlist", async () => {
  for (const path of [
    "/admin",
    "/admin/organizations",
    "/account",
    "/account/profile",
    "/api/health",
    "/auth/mfa",
    "/dashboard",
    "/error",
    "/logout",
    "/home",
    "/projects/create",
    "/projects/drafts",
    "/organization/join/invite",
    "/signup/success",
    "/reset-password",
    "/preview/home-demo",
    "/projects/[id]",
    "/guardian-action/example-token",
    "/new-private-route",
  ]) {
    assert.equal(await config.transform(config, path), null, path);
  }

  for (const path of expectedPaths) {
    assert.equal((await config.transform(config, path)).loc, path);
  }
});

test("sitemap fields retain configured metadata", async () => {
  const result = await config.transform(
    { autoLastmod: false, priority: 0.7, changefreq: "daily" },
    "/projects",
  );
  assert.equal(result.priority, 0.7);
  assert.equal(result.changefreq, "daily");
  assert.equal(result.lastmod, undefined);
});
