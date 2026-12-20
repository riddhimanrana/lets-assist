import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DashboardAvatar } from "./DashboardAvatar";
import { dashboardOrganizationIdentity } from "./dashboard-identity";

const certificate = (
  id = "org-1",
  name = "Sample School",
  logo_url: string | null = "/logos/dvhs.png",
) => ({
  organization_name: "Sample School",
  projects: { organizations: { id, name, username: "sample", logo_url } },
});
test("logos and links require an exact, unambiguous certificate identity", () => {
  expect(dashboardOrganizationIdentity(certificate())).toEqual(
    certificate().projects.organizations,
  );
  expect(
    dashboardOrganizationIdentity(certificate("org-1", "Renamed School")),
  ).toBeNull();
  expect(
    dashboardOrganizationIdentity({
      organization_name: "Sample School",
      projects: {
        organizations: [
          certificate().projects.organizations,
          certificate("org-2").projects.organizations,
        ],
      },
    }),
  ).toBeNull();
  expect(
    dashboardOrganizationIdentity({
      organization_name: "Sample School",
      projects: null,
    }),
  ).toBeNull();
});
test("an existing image is passed unchanged to the actual shared avatar image", () => {
  const tree = DashboardAvatar({
    name: "Sample School",
    src: "/logos/dvhs.png",
  });
  const children = tree.props.children;
  expect(children[0].props.src).toBe("/logos/dvhs.png");
  expect(children[0].props.alt).toBe("");
  expect(children[1].props.children.props.fullName).toBe("Sample School");
});
test("missing profile and project imagery retains initials in a stable frame", () => {
  for (const square of [false, true]) {
    const markup = renderToStaticMarkup(
      createElement(DashboardAvatar, {
        name: "Maple Tutors",
        src: null,
        square,
      }),
    );
    expect(markup).toContain("MT");
    expect(markup).toContain("size-12");
    expect(markup).toContain('data-slot="avatar-fallback"');
    expect(markup).not.toContain('src="undefined"');
  }
});
