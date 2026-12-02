import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  PrintableAttendanceSheets,
  type PrintableSheet,
} from "./PrintableAttendanceSheets";
import {
  ATTENDANCE_SHEET_GEOMETRY,
  DEFAULT_ATTENDANCE_SHEET_OPTIONS,
  attendanceSheetCode,
  layoutAttendanceSheet,
  type AttendanceSheetOptions,
} from "@/lib/attendance/sheet-layout";

const sheetId = "91c205a3-1111-4111-8111-111111111111";
const scanUrl = `https://app.example.test/projects/fictional-project/paper-signups?sheet=${sheetId}`;

function options(
  overrides: Partial<AttendanceSheetOptions> = {},
): AttendanceSheetOptions {
  return { ...DEFAULT_ATTENDANCE_SHEET_OPTIONS, ...overrides };
}

/** Thirty fictional signups, so a compact letter sheet needs two pages. */
const people = Array.from({ length: 30 }, (_, index) => ({
  name: `Volunteer${index + 1} Family${String(index + 1).padStart(2, "0")}`,
}));

function sheet(
  sheetOptions: AttendanceSheetOptions,
  overrides: Partial<PrintableSheet> = {},
): PrintableSheet {
  return {
    key: sheetId,
    code: attendanceSheetCode(sheetId),
    scanUrl,
    projectTitle: "Park <cleanup>",
    sessionLabel: "Morning session",
    timezone: "America/Los_Angeles",
    startsAt: "2026-09-20T17:00:00Z",
    endsAt: "2026-09-20T19:00:00Z",
    layout: layoutAttendanceSheet(people, sheetOptions),
    ...overrides,
  };
}

function render(
  sheetOptions: AttendanceSheetOptions,
  sheets: PrintableSheet[] = [sheet(sheetOptions)],
) {
  return renderToStaticMarkup(
    <PrintableAttendanceSheets sheets={sheets} options={sheetOptions} />,
  );
}

const count = (html: string, text: string) => html.split(text).length - 1;
// Some ICU versions put a narrow no-break space before AM and PM.
const clock = (time: string, meridiem: "AM" | "PM") =>
  `${time}[ \\u202f]${meridiem}`;

type Element = { type: unknown; props: Record<string, unknown> };
/** Every element the component returns, without rendering child components. */
function elements(
  sheetOptions: AttendanceSheetOptions,
  sheets: PrintableSheet[],
) {
  const found: Element[] = [];
  function visit(value: unknown) {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!value || typeof value !== "object" || !("props" in value)) return;
    const element = value as Element;
    found.push(element);
    Object.values(element.props).forEach(visit);
  }
  visit(PrintableAttendanceSheets({ sheets, options: sheetOptions }));
  return found;
}

describe("printable attendance sheets", () => {
  test("each page identifies its sheet, session, date, time zone, and page count", () => {
    const sheetOptions = options({ walkInLines: 10 });
    const printable = sheet(sheetOptions);
    expect(printable.layout.pages).toHaveLength(2);
    const html = render(sheetOptions, [printable]);
    expect(count(html, '<section class="attendance-print-page"')).toBe(2);
    for (const text of [
      "Sheet 91C2-05A3",
      "<strong>Morning session</strong> · Sunday, September 20, 2026",
      "<h2>Park &lt;cleanup&gt;</h2>",
      "Attendance sheet",
      "Example: 9:05 AM",
      "Keep this sheet private.",
    ])
      expect(count(html, text)).toBe(2);
    expect(
      html.match(
        new RegExp(
          `${clock("10:00", "AM")} – ${clock("12:00", "PM")} PDT`,
          "g",
        ),
      ),
    ).toHaveLength(2);
    expect(count(html, "Page 1 of 2")).toBe(1);
    expect(count(html, "Page 2 of 2")).toBe(1);
    expect(html).toContain('aria-label="Morning session, page 1 of 2"');
    expect(html).toContain('aria-label="Morning session, page 2 of 2"');
    expect(html).not.toContain("<cleanup>");
  });

  test("a preview is marked as one until the sheet is prepared", () => {
    const sheetOptions = options();
    const html = render(sheetOptions, [
      sheet(sheetOptions, { key: "preview-oneTime", code: null }),
    ]);
    expect(html).toContain("Sheet PREVIEW");
    expect(html).not.toContain("91C2");
  });

  test("every page carries a QR code that opens the scan page for its sheet", () => {
    const sheetOptions = options();
    const printable = sheet(sheetOptions);
    const codes = elements(sheetOptions, [printable]).filter(
      ({ props }) => typeof props.value === "string" && "ecLevel" in props,
    );
    expect(codes.map(({ props }) => props.value)).toEqual([scanUrl, scanUrl]);
    expect(codes.map(({ props }) => props.id)).toEqual([
      `attendance-qr-${sheetId}-1`,
      `attendance-qr-${sheetId}-2`,
    ]);
    // Black on white with no logo, so a phone camera reads it from paper.
    for (const { props } of codes) {
      expect(props.fgColor).toBe("#000000");
      expect(props.bgColor).toBe("#FFFFFF");
      expect(props).not.toHaveProperty("logoImage");
    }
    const html = render(sheetOptions, [printable]);
    expect(count(html, "<canvas")).toBe(2);
    expect(html).toContain(`<canvas id="attendance-qr-${sheetId}-1"`);
  });

  test("each line prints its number once at both ends and each name once", () => {
    const sheetOptions = options({ walkInLines: 10 });
    const printable = sheet(sheetOptions);
    const html = render(sheetOptions, [printable]);
    const lines = printable.layout.pages.flatMap((page) =>
      page.blocks.flatMap((block) => block.lines),
    );
    expect(lines).toHaveLength(40);
    for (const line of lines) {
      expect(
        count(html, `<td class="attendance-cell-number">${line.number}</td>`),
      ).toBe(1);
      expect(
        count(
          html,
          `<td class="attendance-cell-number" aria-hidden="true">${line.number}</td>`,
        ),
      ).toBe(1);
      if (line.kind === "name")
        expect(
          count(html, `<td class="attendance-cell-name">${line.name}</td>`),
        ).toBe(1);
    }
    expect(count(html, '<td class="attendance-cell-name"></td>')).toBe(10);
    // A row is a number, a name, two time boxes and the number again.
    expect(count(html, "<tr><td")).toBe(40);
    expect(
      count(
        html,
        '</td><td></td><td></td><td class="attendance-cell-number" aria-hidden="true">',
      ),
    ).toBe(40);
    const tables = count(html, "<table");
    expect(tables).toBe(3);
    expect(count(html, '<th scope="col">#</th>')).toBe(tables);
    expect(count(html, '<th scope="col" aria-hidden="true">#</th>')).toBe(
      tables,
    );
  });

  test("walk-in lines sit under their own heading and ask people to print", () => {
    const html = render(options({ walkInLines: 10 }));
    expect(
      count(html, '<div class="attendance-sheet-block" data-kind="name">'),
    ).toBe(2);
    expect(
      count(html, '<div class="attendance-sheet-block" data-kind="blank">'),
    ).toBe(1);
    expect(html).toContain(
      '<div class="attendance-sheet-block-title"><strong>Not on the list?</strong><span>Print your name, then write your times.</span></div>',
    );
    expect(count(html, '<th scope="col">Name (print clearly)</th>')).toBe(1);
    expect(count(html, '<th scope="col">Name</th>')).toBe(2);
  });

  test("one visit prints a single pair of time columns", () => {
    const html = render(options({ walkInLines: 10 }));
    expect(count(html, '<th scope="col">Time in</th>')).toBe(3);
    expect(count(html, '<th scope="col">Time out</th>')).toBe(3);
    expect(count(html, 'data-visits="1"')).toBe(3);
    expect(html).not.toContain("Time in 1");
    expect(count(html, '<col class="attendance-col-time"/>')).toBe(6);
  });

  test("a second visit adds a numbered second pair of time columns", () => {
    const html = render(options({ walkInLines: 10, secondVisit: true }));
    for (const heading of [
      "Time in 1",
      "Time out 1",
      "Time in 2",
      "Time out 2",
    ])
      expect(count(html, `<th scope="col">${heading}</th>`)).toBe(3);
    expect(count(html, 'data-visits="2"')).toBe(3);
    expect(html).not.toContain('<th scope="col">Time in</th>');
    expect(count(html, '<col class="attendance-col-time"/>')).toBe(12);
    expect(
      count(
        html,
        '</td><td></td><td></td><td></td><td></td><td class="attendance-cell-number" aria-hidden="true">',
      ),
    ).toBe(40);
  });

  test("the email column is printed only on lines people fill in themselves", () => {
    const html = render(options({ walkInLines: 10, emailColumn: true }));
    expect(count(html, '<th scope="col">Email</th>')).toBe(1);
    expect(count(html, '<col class="attendance-col-email"/>')).toBe(1);
    expect(count(html, 'data-email="true"')).toBe(1);
    expect(count(html, 'data-email="false"')).toBe(2);
    expect(html).toContain("Print your name and email, then write your times.");
    expect(render(options({ walkInLines: 10 }))).not.toContain("Email");
  });

  test("a blank sheet prints only empty numbered lines", () => {
    const sheetOptions = options({ style: "blank", blankPages: 2 });
    const html = render(sheetOptions);
    expect(count(html, '<section class="attendance-print-page"')).toBe(2);
    expect(count(html, '<td class="attendance-cell-name"></td>')).toBe(50);
    expect(html).not.toContain("Family");
    expect(html).not.toContain("attendance-sheet-block-title");
  });

  test("grouped lists print their headings", () => {
    const sheetOptions = options({ grouped: true, walkInLines: 0 });
    const html = render(sheetOptions, [
      sheet(sheetOptions, {
        layout: layoutAttendanceSheet(
          people.map((person, index) => ({
            ...person,
            group: index % 3 === 0 ? "Adults" : "Students",
          })),
          sheetOptions,
          ["Students", "Adults"],
        ),
      }),
    ]);
    expect(html).toContain(
      "<strong>Students · 20</strong><span>Find your name, then write your times.</span>",
    );
    expect(html).toContain("<strong>Adults · 10</strong>");
    expect(html.indexOf("Students · 20")).toBeLessThan(
      html.indexOf("Adults · 10"),
    );
    expect(count(html, '<section class="attendance-print-page"')).toBe(2);
  });

  test("density and paper size reach the stylesheet", () => {
    expect(render(options())).toContain(
      '<div class="attendance-print-sheets" data-density="compact" data-paper="letter">',
    );
    expect(render(options({ density: "comfortable", paper: "a4" }))).toContain(
      '<div class="attendance-print-sheets" data-density="comfortable" data-paper="a4">',
    );
  });

  test("each sheet numbers its own pages and prints its own code", () => {
    const sheetOptions = options({ walkInLines: 0 });
    const second = "4f00aa10-2222-4222-8222-222222222222";
    const html = render(sheetOptions, [
      sheet(sheetOptions),
      sheet(sheetOptions, {
        key: second,
        code: attendanceSheetCode(second),
        sessionLabel: "Afternoon session",
        startsAt: "2026-09-20T20:00:00Z",
        endsAt: "2026-09-20T23:00:00Z",
        layout: layoutAttendanceSheet(people.slice(0, 3), sheetOptions),
      }),
    ]);
    expect(count(html, "Sheet 91C2-05A3")).toBe(2);
    expect(count(html, "Sheet 4F00-AA10")).toBe(1);
    expect(count(html, "Page 1 of 2")).toBe(1);
    expect(count(html, "Page 2 of 2")).toBe(1);
    expect(count(html, "Page 1 of 1")).toBe(1);
    expect(html).toContain('aria-label="Afternoon session, page 1 of 1"');
    expect(html).toMatch(
      new RegExp(`${clock("1:00", "PM")} – ${clock("4:00", "PM")} PDT`),
    );
  });

  test("each session uses its own daylight-saving abbreviation", () => {
    const sheetOptions = options({ walkInLines: 0 });
    const html = render(sheetOptions, [
      sheet(sheetOptions, {
        key: "winter",
        sessionLabel: "Winter session",
        startsAt: Date.parse("2026-12-05T17:00:00Z"),
        endsAt: Date.parse("2026-12-05T20:00:00Z"),
        layout: layoutAttendanceSheet(people.slice(0, 2), sheetOptions),
      }),
      sheet(sheetOptions, {
        key: "summer",
        sessionLabel: "Summer session",
        startsAt: Date.parse("2026-07-04T16:00:00Z"),
        endsAt: Date.parse("2026-07-04T19:00:00Z"),
        layout: layoutAttendanceSheet(people.slice(0, 2), sheetOptions),
      }),
    ]);
    expect(html).toContain(
      "<strong>Winter session</strong> · Saturday, December 5, 2026",
    );
    expect(html).toContain(
      "<strong>Summer session</strong> · Saturday, July 4, 2026",
    );
    const nine = `${clock("9:00", "AM")} – ${clock("12:00", "PM")}`;
    expect(html.match(new RegExp(`${nine} PST`, "g"))).toHaveLength(1);
    expect(html.match(new RegExp(`${nine} PDT`, "g"))).toHaveLength(1);
    // Winter is never printed in daylight time, nor summer in standard time.
    expect(html.indexOf("PST")).toBeLessThan(html.indexOf("Summer session"));
    expect(html.indexOf("PDT")).toBeGreaterThan(html.indexOf("Summer session"));
  });

  test("a session that ends on a later local date prints both dates", () => {
    const sheetOptions = options({ walkInLines: 0 });
    const html = render(sheetOptions, [
      sheet(sheetOptions, {
        startsAt: "2026-09-21T04:00:00Z",
        endsAt: "2026-09-21T09:00:00Z",
        layout: layoutAttendanceSheet(people.slice(0, 2), sheetOptions),
      }),
    ]);
    expect(html).toContain(
      "Sunday, September 20, 2026 to Monday, September 21, 2026",
    );
  });

  test("a sheet carries names and nothing else about the people on it", () => {
    const html = render(options({ walkInLines: 10, emailColumn: true }));
    expect(html).not.toContain("@");
    expect(html).not.toContain("Phone");
    expect(html).not.toContain("signup");
    // The scan link lives in the QR code, never in readable text.
    expect(html).not.toContain("paper-signups");
  });
});

describe("print stylesheet", () => {
  const stylesheet = () =>
    Bun.file(new URL("./print.css", import.meta.url)).text();
  const g = ATTENDANCE_SHEET_GEOMETRY;

  test("mirrors the geometry the layout uses to decide what fits", async () => {
    const css = await stylesheet();
    for (const declaration of [
      `--sheet-margin: ${g.marginMm}mm;`,
      `--sheet-header: ${g.headerMm}mm;`,
      `--sheet-footer: ${g.footerMm}mm;`,
      `--sheet-row: ${g.rowMm.compact}mm;`,
      `--sheet-paper-w: ${g.paperWidthMm.letter}mm;`,
      `--sheet-paper-h: ${g.paperHeightMm.letter}mm;`,
    ])
      expect(css).toContain(declaration);
    /** The body of the rule whose whole selector is `selector`. */
    const rule = (selector: string) => {
      const opening = `\n${selector} {`;
      let start = css.indexOf(opening);
      // Skip a selector list that merely ends with this selector.
      while (start > 0 && css[start - 1] === ",")
        start = css.indexOf(opening, start + 1);
      expect(start).toBeGreaterThanOrEqual(0);
      return css.slice(start, css.indexOf("}", start));
    };
    expect(rule('.attendance-print-sheets[data-paper="a4"]')).toContain(
      `--sheet-paper-w: ${g.paperWidthMm.a4}mm;`,
    );
    expect(rule('.attendance-print-sheets[data-paper="a4"]')).toContain(
      `--sheet-paper-h: ${g.paperHeightMm.a4}mm;`,
    );
    expect(
      rule('.attendance-print-sheets[data-density="comfortable"]'),
    ).toContain(`--sheet-row: ${g.rowMm.comfortable}mm;`);
    expect(rule(".attendance-print-page th")).toContain(
      `height: ${g.tableHeadMm}mm;`,
    );
    expect(rule(".attendance-print-page td")).toContain(
      "height: var(--sheet-row);",
    );
    expect(rule(".attendance-sheet-block-title")).toContain(
      `height: ${g.blockTitleMm}mm;`,
    );
    expect(rule(".attendance-sheet-block + .attendance-sheet-block")).toContain(
      `margin-top: ${g.blockGapMm}mm;`,
    );
    expect(rule(".attendance-sheet-header")).toContain(
      "height: var(--sheet-header);",
    );
    expect(rule(".attendance-sheet-footer")).toContain(
      "height: var(--sheet-footer);",
    );
  });

  test("a fixed-height page cannot spill onto a second sheet of paper", async () => {
    const css = await stylesheet();
    const page = css.slice(css.indexOf(".attendance-print-page {"));
    expect(page).toContain("height: var(--sheet-paper-h);");
    expect(page).toContain("overflow: hidden;");
    const print = css.slice(css.indexOf("@media print"));
    expect(print).toContain("break-after: page");
    expect(print).toContain("break-inside: avoid");
    expect(print).toContain(".attendance-print-page:last-child");
    expect(print).toContain("zoom: 1 !important");
  });

  test("prints only the sheets, with shaded alternate lines", async () => {
    const css = await stylesheet();
    const print = css.slice(css.indexOf("@media print"));
    expect(print).toContain(
      ".attendance-print-controls {\n    display: none !important;",
    );
    const zebra = css.slice(
      css.indexOf(".attendance-print-page tbody tr:nth-child(even) td {"),
    );
    expect(zebra.slice(0, zebra.indexOf("}"))).toContain(
      "print-color-adjust: exact;",
    );
  });
});
