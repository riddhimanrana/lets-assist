import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AttendanceExport } from "./AttendanceExport";

const buttonsIn = (html: string) =>
  [
    ...html.matchAll(
      /(<button[^>]*data-slot="(?:button|dialog-trigger)"[^>]*>)(.*?)<\/button>/gu,
    ),
  ].map((match) => ({
    tag: match[1],
    label: match[2].replace(/<svg.*?<\/svg>/gu, "").trim(),
    icons: match[2].match(/data-icon="inline-start"/g)?.length ?? 0,
  }));

test("offers the hours summary beside the audit exports with one line on its purpose", () => {
  const html = renderToStaticMarkup(
    <AttendanceExport scope="project" scopeId="project-a" sessionId="all" />,
  );
  const buttons = buttonsIn(html);
  expect(buttons.map((button) => button.label)).toEqual([
    "Export CSV",
    "Export JSON",
    "Hours summary",
  ]);
  // All three are the same secondary control: one style, one leading icon.
  expect(new Set(buttons.map((button) => button.tag)).size).toBe(1);
  expect(buttons.map((button) => button.icons)).toEqual([1, 1, 1]);
  expect(buttons[0].tag).not.toContain("bg-primary");
  expect(html).toContain(
    "The hours summary lists each person&#x27;s total as decimal hours, for entering into another system or a spreadsheet.",
  );
  // General wording for any organization.
  expect(html).not.toMatch(/scout/iu);
});

test("the dialog variant is one compact Export button until it opens", () => {
  const html = renderToStaticMarkup(
    <AttendanceExport
      variant="dialog"
      scope="project"
      scopeId="project-a"
      sessionId="all"
      sessionLabel="All sessions"
    />,
  );
  const buttons = buttonsIn(html);
  expect(buttons.map((button) => button.label)).toEqual(["Export"]);
  expect(buttons[0].icons).toBe(1);
  expect(buttons[0].tag).not.toContain("bg-primary");
  expect(html).not.toContain("Export volunteer hours");
});
