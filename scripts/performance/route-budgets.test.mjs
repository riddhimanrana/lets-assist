import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { gzipSync } from "node:zlib";
import { routeBudgets } from "./route-budgets.mjs";

test("a cold route counts shared chunks once, ignores metadata, and fails on missing or malformed evidence", () => {
  const root = mkdtempSync(join(tmpdir(), "js-budget-"));
  const route = "/fixture/page";
  const shared = "static/chunks/common.js";
  const page = "static/chunks/view.js";
  const limit = { [route]: 1 };
  try {
    mkdirSync(join(root, "server/app/fixture"), { recursive: true });
    mkdirSync(join(root, "static/chunks"), { recursive: true });
    writeFileSync(
      join(root, "build-manifest.json"),
      JSON.stringify({
        rootMainFiles: [shared],
        pagesChunkGroupBootstrapParams: { [route]: { otherChunks: [shared] } },
      }),
    );
    const manifest = join(
      root,
      "server/app/fixture/page_client-reference-manifest.js",
    );
    const entry = (chunks) =>
      writeFileSync(
        manifest,
        `globalThis.__RSC_MANIFEST["/fixture/page"] = ${JSON.stringify({
          entryJSFiles: {
            "[project]/app/layout": [shared],
            "[project]/app/fixture/page": chunks,
            "[project]/app/icon--metadata": ["ignored.js"],
          },
        })};\n`,
      );
    entry([shared, page]);
    writeFileSync(join(root, shared), "shared");
    expect(() => routeBudgets(root, limit)).toThrow();
    writeFileSync(join(root, page), "page");
    const expected = gzipSync("shared").length + gzipSync("page").length;
    expect(routeBudgets(root, limit)).toEqual([
      { route, gzipBytes: expected, limit: 1, passed: true },
    ]);
    expect(routeBudgets(root, { [route]: 0 })[0].passed).toBe(false);
    entry(["static/chunks/../../secret.js"]);
    expect(() => routeBudgets(root, limit)).toThrow("Unexpected");
    entry([]);
    expect(() => routeBudgets(root, limit)).toThrow("Missing page chunks");
    writeFileSync(manifest, "throw new Error('never execute build output');");
    expect(() => routeBudgets(root, limit)).toThrow("Missing client manifest");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
