// Estimate the first-load JavaScript identified by the pinned Turbopack
// manifests. Shared chunks count once per cold route. Count bytes, not time:
// this says nothing about round trips, cache hits, HTML or later user actions.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

export const budgetsKiB = {
  "/(landing)/page": 655,
  "/login/page": 490,
  "/home/page": 535,
  "/dashboard/page": 515,
  "/projects/[id]/page": 600,
  "/projects/[id]/edit/page": 600,
  "/projects/create/page": 1030,
  "/projects/page": 540,
  "/anonymous/[id]/page": 525,
  "/organization/[id]/page": 1020,
  "/organization/[id]/settings/page": 590,
  "/admin/plugins/page": 990,
  "/projects/[id]/signups/page": 470,
  "/projects/[id]/attendance/page": 465,
  "/projects/[id]/hours/page": 510,
  "/attend/[projectId]/page": 495,
  "/profile/[username]/page": 455,
  "/admin/page": 440,
  "/admin/moderation/page": 435,
};

function entryFiles(route, source) {
  // Parse the route assignment as data. Never evaluate the built script.
  const prefix = `globalThis.__RSC_MANIFEST[${JSON.stringify(route)}] = `;
  const assignment = source.split("\n").find((line) => line.startsWith(prefix));
  if (!assignment) throw new Error("Missing client manifest for " + route);
  const { entryJSFiles } = JSON.parse(
    assignment.slice(prefix.length).trim().replace(/;$/u, ""),
  );
  const entries = Object.entries(entryJSFiles);
  if (
    !entries.some(
      ([name, files]) =>
        name.endsWith(route) && Array.isArray(files) && files.length,
    )
  )
    throw new Error("Missing page chunks for " + route);
  return entries.flatMap(([name, files]) => {
    if (!/\/(?:page|layout|template|loading|not-found|error)$/u.test(name))
      return [];
    if (!Array.isArray(files))
      throw new Error("Invalid chunk group for " + route);
    return files;
  });
}

export function routeBudgets(directory, limits = budgetsKiB) {
  const manifest = JSON.parse(
    readFileSync(join(directory, "build-manifest.json"), "utf8"),
  );
  const sizes = new Map();
  return Object.entries(limits).map(([route, limit]) => {
    const bootstrap =
      manifest.pagesChunkGroupBootstrapParams?.[route]?.otherChunks;
    if (
      !Array.isArray(bootstrap) ||
      !Array.isArray(manifest.rootMainFiles) ||
      !manifest.rootMainFiles.length
    )
      throw new Error("Invalid build manifest for " + route);
    const entries = entryFiles(
      route,
      readFileSync(
        join(directory, "server/app", route + "_client-reference-manifest.js"),
        "utf8",
      ),
    );
    const files = new Set([
      ...manifest.rootMainFiles,
      ...bootstrap,
      ...entries,
    ]);
    let gzipBytes = 0;
    for (const file of files) {
      if (
        typeof file !== "string" ||
        !/^static\/chunks\/[a-zA-Z0-9_.~-]+\.js$/u.test(file)
      )
        throw new Error("Unexpected JavaScript chunk path for " + route);
      if (!sizes.has(file)) {
        const raw = readFileSync(join(directory, file));
        if (!raw.length) throw new Error("Empty JavaScript chunk for " + route);
        sizes.set(file, gzipSync(raw).length);
      }
      gzipBytes += sizes.get(file);
    }
    return { route, gzipBytes, limit, passed: gzipBytes <= limit * 1024 };
  });
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  for (const { route, gzipBytes, limit, passed } of routeBudgets(".next")) {
    console.log(
      `${passed ? "PASS" : "FAIL"} ${route} ${(gzipBytes / 1024).toFixed(1)} / ${limit} KiB gzip`,
    );
    if (!passed) process.exitCode = 1;
  }
}
