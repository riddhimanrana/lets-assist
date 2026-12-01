import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("only the latest Vercel-owned status for the exact SHA authorizes a preview", () => {
  const directory = mkdtempSync(join(tmpdir(), "hosted-vercel-preview-"));
  const sha = "a".repeat(40);
  const success = {
    id: 10,
    context: "Vercel",
    state: "success",
    target_url: "https://vercel.com/team/project/deployment",
    creator: { login: "vercel[bot]" },
  };
  try {
    writeFileSync(
      join(directory, "gh"),
      '#!/bin/sh\n[ "$*" = "api --paginate --slurp repos/example/app/commits/$DEPLOYED_APP_SHA/statuses?per_page=100" ] || exit 2\ncat "$FIXTURE_FILE"\n',
      { mode: 0o700 },
    );
    const check = (pages: unknown[][]) => {
      const fixture = join(directory, "statuses.json");
      writeFileSync(fixture, JSON.stringify(pages));
      return spawnSync(
        "bash",
        [join(import.meta.dir, "verify-vercel-preview.sh")],
        {
          env: {
            NODE_ENV: "test",
            PATH: directory + ":" + process.env.PATH,
            DEPLOYED_APP_SHA: sha,
            GITHUB_REPOSITORY: "example/app",
            FIXTURE_FILE: fixture,
          },
        },
      ).status;
    };
    expect(check([[{ ...success, id: 9, state: "failure" }], [success]])).toBe(
      0,
    );
    for (const newer of [
      { state: "failure" },
      { creator: { login: "other" } },
      { target_url: "https://vercel.com.example.org/deployment" },
    ]) {
      expect(check([[success], [{ ...success, ...newer, id: 11 }]])).toBe(1);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
