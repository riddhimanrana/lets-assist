import { expect, test } from "bun:test";
import { formatMemberCount } from "./member-count";
import { getMemberName } from "@/app/organization/[id]/members-shared";

test("the public count describes a directory independently of a group’s size", () => {
  expect(formatMemberCount(null, "directory")).toBe("Members private");
  expect(formatMemberCount(0, "directory")).toBe("No public listings");
  expect(formatMemberCount(1, "directory")).toBe("1 listed member");
  expect(formatMemberCount(1032, "directory")).toBe("1,032 listed members");
  expect(formatMemberCount(1, "roster")).toBe("1 member");
  expect(formatMemberCount(1032, "roster")).toBe("1,032 members");
});

test("unavailable names use only a visible profile or neutral label", () => {
  expect(getMemberName({ profiles: null })).toBe("Private profile");
  expect(
    getMemberName({ profiles: { username: "volunteer", full_name: "  " } }),
  ).toBe("@volunteer");
  expect(getMemberName({ profiles: [{ full_name: "River" }] })).toBe("River");
});
