import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const paths = [
  "app/organization/create/actions.ts",
  "app/projects/create/server/create-for-user.ts",
  "app/projects/create/server/drafts.ts",
  "app/projects/[id]/server/lifecycle.ts",
];

describe("trusted membership uses the caller-scoped database boundary", () => {
  for (const path of paths) {
    test(`${path} does not query the protected profiles table`, () => {
      const source = readFileSync(path, "utf8");
      expect(source).not.toMatch(/\.from\("profiles"\)/);
      expect(source).toMatch(
        /\.rpc\(\s*"is_trusted_member",\s*\{\s*p_user: user.id/,
      );
    });
  }

  test("directory, organization creation and trusted applications check the signed-in account on the server", () => {
    const helper = readFileSync("lib/organization/trusted-access.ts", "utf8");
    expect(helper).toMatch(
      /\.rpc\(\s*"is_trusted_member",\s*\{\s*p_user: userId/,
    );
    expect(helper).toContain('.eq("user_id", userId)');
    expect(helper).not.toContain('.from("profiles")');
    for (const path of [
      "app/organization/page.tsx",
      "app/organization/create/page.tsx",
      "app/trusted-member/page.tsx",
      "app/trusted-member/actions.ts",
    ]) {
      const source = readFileSync(path, "utf8");
      expect(source).toContain("readTrustedAccess(supabase, user.id)");
      if (path === "app/trusted-member/page.tsx") {
        expect(source).toMatch(
          /\.from\("profiles"\)\s*\.select\("full_name"\)\s*\.eq\("id", user.id\)/,
        );
        expect(source.match(/\.from\("profiles"\)/g)).toHaveLength(1);
      } else expect(source).not.toContain('.from("profiles")');
    }
    const form = readFileSync("app/trusted-member/submit-form.tsx", "utf8");
    expect(form).toContain("await submitTrustedMember(");
    expect(form).not.toMatch(/\.(?:from|rpc)\(/);
  });

  test("project creation loads the authenticated creator's real avatar column", () => {
    const source = readFileSync("app/projects/create/page.tsx", "utf8");
    expect(source).not.toContain("profile_image_url");
    expect(source).not.toContain('.from("profiles")');
    expect(source).toContain("getProjectCreatorProfileById(user.id)");
    expect(source).toContain("userProfile?.avatar_url");
    expect(source).toMatch(
      /\.rpc\(\s*"is_trusted_member",\s*\{\s*p_user: user.id/u,
    );
    expect(source.indexOf("if (!user)")).toBeLessThan(
      source.indexOf("getProjectCreatorProfileById(user.id)"),
    );
  });
});
