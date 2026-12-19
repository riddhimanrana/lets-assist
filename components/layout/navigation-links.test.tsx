import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { HomeHeaderActions } from "@/app/home/HomeHeaderActions";
import OrganizationVerificationSection from "@/app/organization/[id]/settings/OrganizationVerificationSection";
import { AttendanceTools } from "@/components/projects/AttendanceTools";

function destinations(html: string) {
  return Array.from(html.matchAll(/<a\b[^>]*>/g), ([tag]) => {
    expect(tag).not.toContain('role="button"');
    expect(tag).toContain("focus-visible:");
    return tag.match(/href="([^"]+)"/)?.[1];
  });
}

test("home shortcuts are keyboard links and keep admin navigation scoped", () => {
  expect(
    destinations(renderToStaticMarkup(<HomeHeaderActions isAdmin={false} />)),
  ).toEqual(["/projects/create"]);
  expect(
    destinations(renderToStaticMarkup(<HomeHeaderActions isAdmin />)),
  ).toEqual(["/admin", "/projects/create"]);
});

test("paper attendance shortcuts are links and an injected export stays a button", () => {
  const markup = renderToStaticMarkup(
    <AttendanceTools projectId="synthetic">
      <button type="button">Export</button>
    </AttendanceTools>,
  );
  expect(destinations(markup)).toEqual([
    "/projects/synthetic/attendance-sheet",
    "/projects/synthetic/paper-signups?mode=scan",
    "/projects/synthetic/paper-signups?mode=manual",
  ]);
  expect(markup).toContain('<button type="button">Export</button>');
});

test("verification uses a mail link only when an organization can apply", () => {
  expect(
    destinations(
      renderToStaticMarkup(
        <OrganizationVerificationSection verified={false} />,
      ),
    ),
  ).toEqual(["mailto:support@lets-assist.com"]);
  expect(
    destinations(
      renderToStaticMarkup(<OrganizationVerificationSection verified />),
    ),
  ).toEqual([]);
});
