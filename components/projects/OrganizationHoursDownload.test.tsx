import { expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Render the open dialog without a browser portal.
const content = ({ children }: { children: ReactNode }) => <>{children}</>;
mock.module("@/components/ui/dialog", () => ({
  Dialog: content,
  DialogTrigger: () => null,
  DialogContent: content,
  DialogHeader: content,
  DialogTitle: content,
  DialogDescription: content,
  DialogFooter: content,
}));

const { AttendanceExport } = await import("./AttendanceExport");

test("the organization dialog starts with a CSV summary for all projects and dates", () => {
  const html = renderToStaticMarkup(
    <AttendanceExport
      scope="organization"
      scopeId="org"
      variant="dialog"
      projects={[{ id: "garden", title: "Garden cleanup" }]}
    />,
  );
  expect(html).toContain('value="" selected="">All projects</option>');
  expect(html).toContain('value="garden">Garden cleanup</option>');
  expect(html.match(/Any date/g)).toHaveLength(2);
  expect(html).toContain(
    'value="summary" selected="">Hours summary (CSV)</option>',
  );
  expect(html).toContain('value="csv">Attendance details (CSV)</option>');
  expect(html).toContain('value="json">Attendance details (JSON)</option>');
  expect(html).toContain('aria-checked="false"');
  expect(html).toContain("Download CSV");
  expect(html).not.toContain("Download JSON");
});
