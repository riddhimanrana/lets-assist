import { expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

mock.module("./actions", () => ({
  getOutreachHistory: async () => {
    throw new Error("Rendering the initial view must not contact a provider");
  },
}));

const { OutreachHistory } = await import("./OutreachHistory");

test("history explains its window and distinguishes a queued announcement from delivery", () => {
  const html = renderToStaticMarkup(
    <OutreachHistory organizationId="school" />,
  );
  expect(html).toContain("30 most recent drafts and announcements");
  expect(html).toContain("queued for sending");
  expect(html).toContain("Delivered");
  expect(html).toContain('role="status"');
  expect(html).not.toContain("No announcements yet");
});
