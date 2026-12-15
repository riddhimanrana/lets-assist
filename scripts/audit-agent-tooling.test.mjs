import { describe, expect, test } from "bun:test";

import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  sharesDeliverySkill,
  collectAgentToolingIssues,
} from "./audit-agent-tooling.mjs";

const pointer =
  "Read AGENTS.md and .agents/skills/lets-assist-delivery/SKILL.md.";

function validInput() {
  return {
    agentGuide:
      "Repository rules override generic skills and tool defaults. " + pointer,
    claudeGuide: pointer,
    copilotGuide: pointer,
    cursorGuide: pointer,
    sharedClaudeSkill: true,
    deliverySkill:
      "Keep `development` and `main`. Use origin/development and [deploy-development]. Run `bun run check:integration` and `bun run branches:finish`.",
    mcpConfig: {
      mcpServers: {
        "supabase-local": {
          type: "http",
          url: "http://127.0.0.1:54321/mcp",
        },
        "supabase-production-readonly": {
          type: "http",
          url: "https://mcp.supabase.com/mcp?project_ref=example&read_only=true",
        },
      },
    },
    packageJson: {
      packageManager: "bun@1.4.2",
      scripts: {
        "check:integration": "bash fixture",
        "branches:finish":
          "node scripts/ci/branch-hygiene.mjs --all --apply --strict",
      },
    },
    rootFiles: ["bun.lock", "package.json"],
    workflows: [
      [
        ".github/workflows/ci.yml",
        "steps:\n  - uses: actions/checkout@8e8c483db84b4bee98b60c0593521ed34d9990e8 # v6",
      ],
    ],
  };
}

describe("agent tooling audit", () => {
  test("accepts the reviewed repository posture", () => {
    expect(collectAgentToolingIssues(validInput())).toEqual([]);
  });

  test("keeps every agent on the shared branch, test and release workflow", () => {
    for (const key of [
      "agentGuide",
      "claudeGuide",
      "copilotGuide",
      "cursorGuide",
      "deliverySkill",
    ]) {
      const input = validInput();
      input[key] = "Read AGENTS.md.";
      expect(
        collectAgentToolingIssues(input).some((issue) =>
          issue.includes("integration loop"),
        ),
      ).toBe(true);
    }
  });

  test("rejects writable remote MCPs, duplicate endpoints, and unpinned actions", () => {
    const input = validInput();
    input.mcpConfig.mcpServers = {
      production: { type: "http", url: "http://mcp.example.com/mcp" },
      duplicate: { type: "http", url: "http://mcp.example.com/mcp" },
    };
    input.workflows = [
      [".github/workflows/ci.yml", "steps:\n  - uses: actions/checkout@v6"],
    ];
    const issues = collectAgentToolingIssues(input);
    expect(
      issues.some((issue) => issue.includes("Duplicate MCP endpoint")),
    ).toBe(true);
    expect(issues.some((issue) => issue.includes("must be read-only"))).toBe(
      true,
    );
    expect(issues.some((issue) => issue.includes("unpinned action"))).toBe(
      true,
    );
  });

  test("rejects secret-bearing URLs and raw response logging", () => {
    const input = validInput();
    input.workflows = [
      [
        ".github/workflows/cron.yml",
        'run: curl "https://example.com/job?x-vercel-protection-bypass=${SECRET}"\n  head -c 4000 "$body_file"',
      ],
    ];
    const issues = collectAgentToolingIssues(input);
    expect(issues.some((issue) => issue.includes("bypass secret"))).toBe(true);
    expect(issues.some((issue) => issue.includes("response bodies"))).toBe(
      true,
    );
  });

  test("audits local MCP and launcher configuration when present", () => {
    const input = validInput();
    input.localMcpConfigs = [
      [
        ".vscode/mcp.json",
        {
          servers: {
            resend: { type: "stdio", command: "resend" },
            duplicate: {
              type: "http",
              url: "http://127.0.0.1:54321/mcp",
            },
            "duplicate-again": {
              type: "http",
              url: "http://127.0.0.1:54321/mcp",
            },
          },
        },
      ],
    ];
    input.localConfigSources = [
      [".claude/launch.json", '{"cwd":"/private/tmp/retired-worktree"}'],
    ];
    const issues = collectAgentToolingIssues(input);
    expect(issues.some((issue) => issue.includes("direct Resend"))).toBe(true);
    expect(
      issues.some((issue) => issue.includes("Duplicate MCP endpoint")),
    ).toBe(true);
    expect(issues.some((issue) => issue.includes("temporary-worktree"))).toBe(
      true,
    );
  });
});

test("the Claude alias must resolve the same source, including after the canonical file changes", () => {
  const root = mkdtempSync(join(tmpdir(), "agent-guides-"));
  const source = join(root, ".agents/skills/lets-assist-delivery");
  const copy = join(root, ".claude/skills/lets-assist-delivery");
  try {
    for (const folder of [source, copy]) {
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, "SKILL.md"), "same for now");
    }
    expect(sharesDeliverySkill(root)).toBe(false);
    rmSync(copy, { recursive: true });
    symlinkSync("../../.agents/skills/lets-assist-delivery", copy, "dir");
    expect(sharesDeliverySkill(root)).toBe(true);
    rmSync(join(source, "SKILL.md"));
    expect(sharesDeliverySkill(root)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test("a stale test command and a partial branch cleanup are both reported", () => {
  const input = validInput();
  input.packageJson.scripts["branches:finish"] =
    "node scripts/ci/branch-hygiene.mjs";
  input.deliverySkill += " Run `bun run old:check`.";
  const issues = collectAgentToolingIssues(input);
  expect(issues).toContain("Unknown delivery skill command: old:check");
  expect(issues).toContain(
    "The branch finish command must verify both repositories.",
  );
});
