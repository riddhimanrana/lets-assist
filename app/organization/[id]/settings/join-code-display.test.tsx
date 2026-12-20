import { expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
mock.module("../../create/actions", () => ({
  getOrganizationJoinCode: async () => {
    throw new Error("Server rendering must not read the code");
  },
  regenerateJoinCode: async () => {
    throw new Error("Rendering must not regenerate a code");
  },
}));
const { default: JoinCodeAdminDisplay } =
  await import("./JoinCodeAdminDisplay");

test("reviewing invitation history does not load or expose the school join code", () => {
  const html = renderToStaticMarkup(
    <JoinCodeAdminDisplay
      organizationId="fictional-organization"
      organizationName="Fictional school"
    />,
  );
  expect(html).toContain("Show join code and QR card");
  expect(html).toContain('aria-expanded="false"');
  expect(html).not.toContain("Loading join code");
  expect(html).not.toContain("organization/join?code=");
  expect(html).not.toContain("Copy invitation link");
  expect(html).not.toContain("staff_token");
});
