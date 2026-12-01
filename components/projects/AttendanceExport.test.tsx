import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AttendanceExport } from "./AttendanceExport";

test("offers the hours summary beside the audit exports with one line on its purpose", () => {
  const html = renderToStaticMarkup(
    <AttendanceExport scope="project" scopeId="project-a" sessionId="all" />,
  );
  const buttons = [
    ...html.matchAll(/(<button[^>]*data-slot="button"[^>]*>)(.*?)<\/button>/gu),
  ].map((match) => ({
    tag: match[1],
    label: match[2].replace(/<svg.*?<\/svg>/gu, "").trim(),
    icons: match[2].match(/data-icon="inline-start"/g)?.length ?? 0,
  }));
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
    "Hours summary lists each person&#x27;s hours as a decimal, ready to type into Scoutbook or a spreadsheet.",
  );
});
