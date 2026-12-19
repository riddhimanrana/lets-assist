import { describe, expect, test } from "bun:test";
import { normalizeRedirectPath } from "@/app/signup/redirect-utils";
import {
  accountSwitchHref,
  invitationPath,
  memberReviewPath,
  resolveAccountEntry,
  staffInvitationPath,
  staffReviewPath,
} from "./account-entry";
import { buildMfaRedirectPath, deriveMfaContinuationPath } from "./mfa";

const token = "20000000-0000-4000-8000-000000000086";
const member = memberReviewPath + "?token=" + token;
const staff = staffReviewPath + "?token=" + token + "&org=fictional-club";
const org = "fictional-club";
describe("account entry links", () => {
  for (const field of ["invite_token", "member_token", "token"]) {
    test(`preserves legacy ${field} through account switching and MFA without the email`, () => {
      const query = {
        [field]: token,
        org,
        redirect: "/home",
        email: "stale@example.test",
      };
      const entry = resolveAccountEntry(query);
      expect(entry).toMatchObject({
        redirectPath: member,
        token,
        invitation: true,
        email: undefined,
      });
      const href = accountSwitchHref(
        "/signup",
        entry.redirectPath,
        "recipient@example.test",
      );
      expect(href).not.toContain("example.test");
      const next = new URL(href, "https://local.test");
      expect(
        resolveAccountEntry(Object.fromEntries(next.searchParams)),
      ).toEqual(entry);
      for (const pathname of ["/signup", "/login"]) {
        expect(
          deriveMfaContinuationPath({
            pathname,
            search: "?" + new URLSearchParams(query),
          }),
        ).toBe(member);
        const mfa = new URL(buildMfaRedirectPath(member), "https://local.test");
        expect(mfa.searchParams.get("redirect")).toBe(member);
      }
    });
  }
  test("a staff link always leads to review, including legacy sign-in links", () => {
    const search = new URLSearchParams({ staff_token: token, org });
    expect(staffInvitationPath(token, org)).toBe(staff);
    expect(resolveAccountEntry(Object.fromEntries(search)).redirectPath).toBe(
      staff,
    );
    for (const pathname of ["/login", "/signup"]) {
      expect(
        deriveMfaContinuationPath({
          pathname,
          search: search.toString(),
          requestedRedirect: "/home",
        }),
      ).toBe(staff);
      expect(
        deriveMfaContinuationPath({ pathname, requestedRedirect: staff }),
      ).toBe(staff);
    }
  });
  test("identical legacy aliases are safe, mixed or ambiguous links cannot select a credential", () => {
    expect(invitationPath({ invite_token: token, member_token: token })).toBe(
      member,
    );
    for (const query of [
      { token: "bad" },
      { token: [token, token] },
      { invite_token: token, member_token: "other" },
    ]) {
      expect(resolveAccountEntry(query).redirectPath).toBe(memberReviewPath);
      expect(resolveAccountEntry(query).token).toBeUndefined();
    }
    expect(invitationPath({ staff_token: token, org, token })).toBe(
      staffReviewPath,
    );
    expect(invitationPath({ staff_token: token, org: [org, org] })).toBe(
      staffReviewPath,
    );
    expect(
      resolveAccountEntry({ redirect: member + "&token=" + token }).token,
    ).toBeUndefined();
    expect(
      resolveAccountEntry({
        redirect: ["/home", "/account"],
        email: ["wrong"],
      }),
    ).toEqual({
      invitation: false,
      token: undefined,
      email: undefined,
      redirectPath: "",
    });
  });
  test("dot segments cannot normalize to a network path", () => {
    for (const input of [
      "/one/..//example.test",
      "/one/%2e%2e//example.test",
      "/..//example.test",
      ["/home"],
    ]) {
      expect(normalizeRedirectPath(input)).toBeNull();
    }
  });
  test("an ordinary form switch preserves the destination and an optional typed address", () => {
    const target = "/projects/create?template=food-drive&note=A%26B";
    const url = new URL(
      accountSwitchHref("/login", target, "local+org@example.test"),
      "https://local.test",
    );
    expect(url.searchParams.get("redirect")).toBe(target);
    expect(url.searchParams.get("email")).toBe("local+org@example.test");
  });
});
