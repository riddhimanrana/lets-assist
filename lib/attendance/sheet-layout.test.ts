import { describe, expect, test } from "bun:test";

import {
  ATTENDANCE_SHEET_GEOMETRY,
  ATTENDANCE_SHEET_LIMITS,
  DEFAULT_ATTENDANCE_SHEET_OPTIONS,
  attendanceSheetCode,
  layoutAttendanceSheet,
  normalizeAttendanceSheetCode,
  resolveAttendanceSheetCode,
  sheetDisplayName,
  sheetGroups,
  sheetRowsPerPage,
  splitDisplayName,
  type AttendanceSheetLayout,
  type AttendanceSheetOptions,
  type AttendanceSheetPerson,
} from "./sheet-layout";

function options(
  overrides: Partial<AttendanceSheetOptions> = {},
): AttendanceSheetOptions {
  return { ...DEFAULT_ATTENDANCE_SHEET_OPTIONS, ...overrides };
}

/** Fictional roster: "Volunteer 001 Family 001", optionally split into groups. */
function people(count: number, groups: string[] = []): AttendanceSheetPerson[] {
  return Array.from({ length: count }, (_, index) => {
    const serial = String(index + 1).padStart(3, "0");
    return {
      name: `Volunteer${serial} Family${serial}`,
      ...(groups.length ? { group: groups[index % groups.length] } : {}),
    };
  });
}

function allLines(layout: AttendanceSheetLayout) {
  return layout.pages.flatMap((page) =>
    page.blocks.flatMap((block) => block.lines),
  );
}

/** Height one laid-out page needs, from the same geometry the CSS follows. */
function usedMm(
  page: AttendanceSheetLayout["pages"][number],
  density: AttendanceSheetOptions["density"],
) {
  const g = ATTENDANCE_SHEET_GEOMETRY;
  return page.blocks.reduce(
    (total, block, index) =>
      total +
      (index > 0 ? g.blockGapMm : 0) +
      (block.title || block.hint ? g.blockTitleMm : 0) +
      g.tableHeadMm +
      block.lines.length * g.rowMm[density],
    0,
  );
}

function bodyMm(paper: AttendanceSheetOptions["paper"]) {
  const g = ATTENDANCE_SHEET_GEOMETRY;
  return (
    g.paperHeightMm[paper] -
    2 * g.marginMm -
    g.headerMm -
    g.footerMm -
    g.slackMm
  );
}

describe("sheetRowsPerPage", () => {
  test("derives line counts from the paper and line height", () => {
    expect(sheetRowsPerPage({ paper: "letter", density: "compact" })).toBe(25);
    expect(sheetRowsPerPage({ paper: "letter", density: "comfortable" })).toBe(
      19,
    );
    expect(sheetRowsPerPage({ paper: "a4", density: "compact" })).toBe(27);
    expect(sheetRowsPerPage({ paper: "a4", density: "comfortable" })).toBe(21);
  });
});

describe("layoutAttendanceSheet pagination", () => {
  const variants: Array<Partial<AttendanceSheetOptions>> = [];
  for (const paper of ["letter", "a4"] as const)
    for (const density of ["compact", "comfortable"] as const)
      for (const grouped of [false, true])
        for (const walkInLines of [0, 4, 37])
          variants.push({ paper, density, grouped, walkInLines });

  test("no page holds more lines or more height than the paper allows", () => {
    for (const variant of variants) {
      for (const count of [0, 1, 2, 24, 25, 26, 49, 51, 120]) {
        const sheetOptions = options(variant);
        const layout = layoutAttendanceSheet(
          people(count, ["Students", "Adults", ""]),
          sheetOptions,
          ["Students", "Adults"],
        );
        const perPage = sheetRowsPerPage(sheetOptions);
        expect(layout.rowsPerPage).toBe(perPage);
        for (const page of layout.pages) {
          const lines = page.blocks.reduce(
            (total, block) => total + block.lines.length,
            0,
          );
          expect(lines).toBeLessThanOrEqual(perPage);
          expect(usedMm(page, sheetOptions.density)).toBeLessThanOrEqual(
            bodyMm(sheetOptions.paper),
          );
        }
      }
    }
  });

  test("line numbers are sequential and unique across pages and groups", () => {
    for (const variant of variants) {
      const layout = layoutAttendanceSheet(
        people(83, ["Students", "Adults", ""]),
        options(variant),
        ["Adults", "Students"],
      );
      const lines = allLines(layout);
      expect(lines.map((line) => line.number)).toEqual(
        lines.map((_, index) => index + 1),
      );
      expect(layout.nameLines).toBe(83);
      expect(layout.nameLines + layout.blankLines).toBe(lines.length);
    }
  });

  test("pages are numbered in order and report the total", () => {
    const layout = layoutAttendanceSheet(people(60), options());
    expect(layout.pages.length).toBeGreaterThan(1);
    expect(layout.pages.map((page) => page.pageNumber)).toEqual(
      layout.pages.map((_, index) => index + 1),
    );
    for (const page of layout.pages)
      expect(page.pageCount).toBe(layout.pages.length);
  });

  test("every person is printed exactly once", () => {
    const roster = people(57);
    const layout = layoutAttendanceSheet(
      roster,
      options({ sort: "first_name", walkInLines: 0 }),
    );
    expect(
      allLines(layout)
        .map((line) => line.name)
        .sort(),
    ).toEqual(roster.map((person) => person.name).sort());
  });

  test("a list that continues on the next page drops its heading", () => {
    const layout = layoutAttendanceSheet(
      people(30),
      options({ walkInLines: 0 }),
    );
    expect(layout.pages).toHaveLength(2);
    expect(layout.pages[0].blocks).toHaveLength(1);
    expect(layout.pages[0].blocks[0].lines).toHaveLength(25);
    expect(layout.pages[1].blocks[0]).toMatchObject({
      kind: "name",
      title: null,
      hint: null,
    });
    expect(layout.pages[1].blocks[0].lines).toHaveLength(5);
  });

  test("an empty roster with no walk-in lines still yields one empty page", () => {
    const layout = layoutAttendanceSheet([], options({ walkInLines: 0 }));
    expect(layout.pages).toEqual([{ pageNumber: 1, pageCount: 1, blocks: [] }]);
    expect(layout.nameLines).toBe(0);
    expect(layout.blankLines).toBe(0);
  });
});

describe("layoutAttendanceSheet walk-in lines", () => {
  test("blank lines follow the single list under their own heading", () => {
    const layout = layoutAttendanceSheet(
      people(6),
      options({ walkInLines: 4 }),
    );
    expect(layout.pages).toHaveLength(1);
    const [names, walkIns] = layout.pages[0].blocks;
    expect(names).toMatchObject({ kind: "name", title: null, hint: null });
    expect(names.lines).toHaveLength(6);
    expect(walkIns).toMatchObject({
      kind: "blank",
      title: "Not on the list?",
      hint: "Print your name, then write your times.",
    });
    expect(walkIns.lines.map((line) => line.number)).toEqual([7, 8, 9, 10]);
    expect(walkIns.lines.every((line) => line.name === "")).toBe(true);
    expect(layout.blankLines).toBe(4);
  });

  test("the hint asks for an email when the email column is printed", () => {
    const layout = layoutAttendanceSheet(
      people(2),
      options({ walkInLines: 3, emailColumn: true }),
    );
    expect(layout.pages[0].blocks[1].hint).toBe(
      "Print your name and email, then write your times.",
    );
  });

  test("a roster nobody has joined prints only untitled walk-in lines", () => {
    const layout = layoutAttendanceSheet([], options({ walkInLines: 5 }));
    expect(layout.pages[0].blocks).toHaveLength(1);
    expect(layout.pages[0].blocks[0]).toMatchObject({
      kind: "blank",
      title: null,
    });
    expect(layout.nameLines).toBe(0);
    expect(layout.blankLines).toBe(5);
  });

  test("walk-in counts are clamped to the supported range", () => {
    const { min, max } = ATTENDANCE_SHEET_LIMITS.walkInLines;
    expect(
      layoutAttendanceSheet(people(3), options({ walkInLines: -8 })).blankLines,
    ).toBe(min);
    expect(
      layoutAttendanceSheet(people(3), options({ walkInLines: 5000 }))
        .blankLines,
    ).toBe(max);
  });
});

describe("layoutAttendanceSheet groups", () => {
  const roster: AttendanceSheetPerson[] = [
    { name: "Avery Stone", group: "Adults" },
    { name: "Blake Reyes", group: "Students" },
    { name: "Casey Quill", group: "Students" },
    { name: "Devon Park", group: " Students " },
    { name: "Emery Nolan", group: "" },
    { name: "Finley Moss" },
    { name: "Gray Lund", group: "Leaders" },
  ];

  test("group order follows the organizer's options, then the alphabet, then ungrouped", () => {
    expect(sheetGroups(roster, ["Students", "Adults", "Unused"])).toEqual([
      "Students",
      "Adults",
      "Leaders",
      "",
    ]);
    expect(sheetGroups(roster)).toEqual(["Adults", "Leaders", "Students", ""]);
    expect(sheetGroups([])).toEqual([]);
  });

  test("repeated option values cannot duplicate printed names", () => {
    expect(sheetGroups(roster, ["Students", "Students", "Adults", ""])).toEqual(
      ["Students", "Adults", "Leaders", ""],
    );
  });

  test("keeps exact option values, trims unknowns and preserves ties within each list", () => {
    const layout = layoutAttendanceSheet(
      [
        { name: "Alex Lane", group: " Team " },
        { name: "Kim Bell", group: "  Team" },
        { name: "alex Lane", group: " Team " },
        { name: "Jo Hall", group: "   " },
        { name: "Alex Lane", group: " Team " },
        { name: "Sam Lee", group: " Guest " },
      ],
      options({ grouped: true, walkInLines: 0 }),
      [
        { value: " Team ", label: "Old label" },
        "Team",
        { value: " Team ", label: "Hosts" },
      ],
    );
    expect(layout.pages.map((page) => page.blocks[0].title)).toEqual([
      "Hosts · 3",
      "Team · 1",
      "Guest · 1",
      "Other · 1",
    ]);
    expect(allLines(layout).map((line) => line.name)).toEqual([
      "Lane, Alex",
      "Lane, alex",
      "Lane, Alex",
      "Bell, Kim",
      "Lee, Sam",
      "Hall, Jo",
    ]);
  });

  test("does not rescan the roster for each printed group", () => {
    let reads = 0;
    const roster = people(300).map(({ name }, index) => ({
      name,
      get group() {
        reads += 1;
        return `Team ${index % 100}`;
      },
    }));
    const layout = layoutAttendanceSheet(
      roster,
      options({ grouped: true, walkInLines: 0 }),
    );
    expect(layout.nameLines).toBe(roster.length);
    expect(layout.pages).toHaveLength(100);
    expect(reads).toBeLessThanOrEqual(2 * roster.length);
  });

  test("each list starts on a new page with a count in its title", () => {
    const layout = layoutAttendanceSheet(
      roster,
      options({ grouped: true, walkInLines: 0 }),
      ["Students", "Adults"],
    );
    expect(layout.pages).toHaveLength(4);
    expect(layout.pages.map((page) => page.blocks[0].title)).toEqual([
      "Students · 3",
      "Adults · 1",
      "Leaders · 1",
      "Other · 2",
    ]);
    for (const page of layout.pages) {
      expect(page.blocks).toHaveLength(1);
      expect(page.blocks[0].hint).toBe(
        "Find your name, then write your times.",
      );
    }
    expect(layout.pages[0].blocks[0].lines.map((line) => line.name)).toEqual([
      "Park, Devon",
      "Quill, Casey",
      "Reyes, Blake",
    ]);
    expect(allLines(layout).map((line) => line.number)).toEqual([
      1, 2, 3, 4, 5, 6, 7,
    ]);
  });

  test("walk-in lines follow each list and name its group", () => {
    const layout = layoutAttendanceSheet(
      roster,
      options({ grouped: true, walkInLines: 2 }),
      ["Students", "Adults"],
    );
    expect(
      layout.pages.map((page) => page.blocks.map((block) => block.title)),
    ).toEqual([
      ["Students · 3", "Students not on the list"],
      ["Adults · 1", "Adults not on the list"],
      ["Leaders · 1", "Leaders not on the list"],
      ["Other · 2", "Other not on the list"],
    ]);
    for (const page of layout.pages) {
      expect(page.blocks[1].kind).toBe("blank");
      expect(page.blocks[1].lines).toHaveLength(2);
    }
    expect(layout.nameLines).toBe(7);
    expect(layout.blankLines).toBe(8);
    expect(allLines(layout).map((line) => line.number)).toEqual(
      Array.from({ length: 15 }, (_, index) => index + 1),
    );
  });

  test("a long group continues without repeating its title", () => {
    const layout = layoutAttendanceSheet(
      people(60, ["Students", "Adults"]),
      options({ grouped: true, walkInLines: 0 }),
      ["Students", "Adults"],
    );
    const titles = layout.pages.map((page) => page.blocks[0].title);
    expect(titles.filter(Boolean)).toEqual(["Students · 30", "Adults · 30"]);
    // The page after each titled page continues that list.
    expect(titles[titles.indexOf("Students · 30") + 1]).toBeNull();
    expect(titles.indexOf("Adults · 30")).toBeGreaterThan(1);
  });

  test("grouping is ignored when everyone shares one group", () => {
    const layout = layoutAttendanceSheet(
      people(4, ["Students"]),
      options({ grouped: true, walkInLines: 1 }),
    );
    expect(layout.pages).toHaveLength(1);
    expect(layout.pages[0].blocks.map((block) => block.title)).toEqual([
      null,
      "Not on the list?",
    ]);
  });

  test("groups are not printed unless grouping is on", () => {
    const layout = layoutAttendanceSheet(
      roster,
      options({ grouped: false, walkInLines: 0 }),
      ["Students", "Adults"],
    );
    expect(layout.pages).toHaveLength(1);
    expect(layout.pages[0].blocks).toHaveLength(1);
    expect(layout.pages[0].blocks[0].title).toBeNull();
  });
});

describe("layoutAttendanceSheet blank style", () => {
  test("prints exactly blankPages full pages of empty lines", () => {
    for (const paper of ["letter", "a4"] as const)
      for (const density of ["compact", "comfortable"] as const)
        for (const blankPages of [1, 2, 7]) {
          const sheetOptions = options({
            style: "blank",
            paper,
            density,
            blankPages,
          });
          const perPage = sheetRowsPerPage(sheetOptions);
          const layout = layoutAttendanceSheet(people(12), sheetOptions);
          expect(layout.pages).toHaveLength(blankPages);
          expect(layout.blankLines).toBe(blankPages * perPage);
          expect(layout.nameLines).toBe(0);
          for (const page of layout.pages) {
            expect(page.blocks).toHaveLength(1);
            expect(page.blocks[0]).toMatchObject({
              kind: "blank",
              title: null,
              hint: null,
            });
            expect(page.blocks[0].lines).toHaveLength(perPage);
          }
          expect(allLines(layout).map((line) => line.number)).toEqual(
            Array.from({ length: blankPages * perPage }, (_, i) => i + 1),
          );
        }
  });

  test("ignores the roster, grouping and walk-in settings", () => {
    const layout = layoutAttendanceSheet(
      people(40, ["Students", "Adults"]),
      options({ style: "blank", grouped: true, walkInLines: 30 }),
      ["Students", "Adults"],
    );
    expect(allLines(layout).every((line) => line.kind === "blank")).toBe(true);
    expect(layout.pages).toHaveLength(2);
  });

  test("page counts are clamped to the supported range", () => {
    const { min, max } = ATTENDANCE_SHEET_LIMITS.blankPages;
    expect(
      layoutAttendanceSheet([], options({ style: "blank", blankPages: 0 }))
        .pages,
    ).toHaveLength(min);
    expect(
      layoutAttendanceSheet([], options({ style: "blank", blankPages: 900 }))
        .pages,
    ).toHaveLength(max);
  });
});

describe("name order and display", () => {
  test("splitDisplayName keeps suffixes with the given names", () => {
    expect(splitDisplayName("Maya Rivera")).toEqual({
      given: "Maya",
      family: "Rivera",
    });
    expect(splitDisplayName("Jordan Lee Vance Jr.")).toEqual({
      given: "Jordan Lee Jr.",
      family: "Vance",
    });
    expect(splitDisplayName("Sam Stone III")).toEqual({
      given: "Sam III",
      family: "Stone",
    });
    expect(splitDisplayName("  Robin   Ash  sr ")).toEqual({
      given: "Robin sr",
      family: "Ash",
    });
  });

  test("single-token and empty names have no family name", () => {
    expect(splitDisplayName("Zed")).toEqual({ given: "Zed", family: "" });
    expect(splitDisplayName("   ")).toEqual({ given: "", family: "" });
  });

  test("a two-word name never loses its only family name to a suffix", () => {
    expect(splitDisplayName("Avery Jr")).toEqual({
      given: "Avery",
      family: "Jr",
    });
  });

  test("sheetDisplayName prints family name first only for last-name order", () => {
    expect(sheetDisplayName("Maya Rivera", "last_name")).toBe("Rivera, Maya");
    expect(sheetDisplayName("Jordan Lee Vance Jr.", "last_name")).toBe(
      "Vance, Jordan Lee Jr.",
    );
    expect(sheetDisplayName("Sam Stone III", "last_name")).toBe(
      "Stone, Sam III",
    );
    expect(sheetDisplayName("Zed", "last_name")).toBe("Zed");
    expect(sheetDisplayName("  Maya   Rivera ", "first_name")).toBe(
      "Maya Rivera",
    );
  });

  const roster = [
    "Maya Rivera",
    "Zed",
    "alex abbott",
    "Sam Stone III",
    "Blake Abbott",
    "Jordan Lee Vance Jr.",
  ].map((name) => ({ name }));

  test("last-name order sorts by family then given name, ignoring case", () => {
    const layout = layoutAttendanceSheet(
      roster,
      options({ sort: "last_name", walkInLines: 0 }),
    );
    expect(allLines(layout).map((line) => line.name)).toEqual([
      "abbott, alex",
      "Abbott, Blake",
      "Rivera, Maya",
      "Stone, Sam III",
      "Vance, Jordan Lee Jr.",
      "Zed",
    ]);
  });

  test("first-name order sorts and prints names as written", () => {
    const layout = layoutAttendanceSheet(
      roster,
      options({ sort: "first_name", walkInLines: 0 }),
    );
    expect(allLines(layout).map((line) => line.name)).toEqual([
      "alex abbott",
      "Blake Abbott",
      "Jordan Lee Vance Jr.",
      "Maya Rivera",
      "Sam Stone III",
      "Zed",
    ]);
  });

  test("people with identical names keep their roster order and both print", () => {
    const layout = layoutAttendanceSheet(
      [
        { name: "Maya Rivera" },
        { name: "Alex Abbott" },
        { name: "Maya Rivera" },
      ],
      options({ walkInLines: 0 }),
    );
    expect(allLines(layout).map((line) => line.name)).toEqual([
      "Abbott, Alex",
      "Rivera, Maya",
      "Rivera, Maya",
    ]);
  });

  test("numbers inside names sort numerically", () => {
    const layout = layoutAttendanceSheet(
      [{ name: "Group 10" }, { name: "Group 9" }, { name: "Group 100" }],
      options({ sort: "first_name", walkInLines: 0 }),
    );
    expect(allLines(layout).map((line) => line.name)).toEqual([
      "Group 9",
      "Group 10",
      "Group 100",
    ]);
  });
});

describe("attendance sheet codes", () => {
  const sheetId = "91c205a3-1111-4111-8111-111111111111";

  test("attendanceSheetCode prints the first eight hex digits as XXXX-XXXX", () => {
    expect(attendanceSheetCode(sheetId)).toBe("91C2-05A3");
    expect(attendanceSheetCode("ABCDEF01-2345-4678-89ab-cdef01234567")).toBe(
      "ABCD-EF01",
    );
  });

  test("normalizeAttendanceSheetCode accepts the printed form in any case", () => {
    expect(normalizeAttendanceSheetCode("91C2-05A3")).toBe("91C205A3");
    expect(normalizeAttendanceSheetCode(" 91c2 05a3 ")).toBe("91C205A3");
    expect(normalizeAttendanceSheetCode("91c205a3")).toBe("91C205A3");
  });

  test("normalizeAttendanceSheetCode undoes common letter-for-digit misreads", () => {
    expect(normalizeAttendanceSheetCode("9IC2-O5A3")).toBe("91C205A3");
    expect(normalizeAttendanceSheetCode("9lC2-Q5A3")).toBe("91C205A3");
    expect(normalizeAttendanceSheetCode("91C2-0SA3")).toBe("91C205A3");
    expect(normalizeAttendanceSheetCode("Z6G1-0000")).toBe("26610000");
  });

  test("normalizeAttendanceSheetCode maps Cyrillic look-alikes", () => {
    // Cyrillic С, А, О, Е, В, З in place of Latin C, A, 0, E, B, 3.
    expect(normalizeAttendanceSheetCode("91С2-05А3")).toBe("91C205A3");
    expect(normalizeAttendanceSheetCode("ОЕВЗ-0000")).toBe("0EB30000");
    expect(normalizeAttendanceSheetCode("91с2-05а3")).toBe("91C205A3");
  });

  test("normalizeAttendanceSheetCode rejects anything that is not eight hex digits", () => {
    for (const value of [
      null,
      undefined,
      "",
      "91C2-05A",
      "91C2-05A33",
      "91C2-05X3",
      "Sheet 91C2-05A3",
      "page 2 of 3",
    ])
      expect(normalizeAttendanceSheetCode(value)).toBeNull();
  });

  const sheets = [
    { id: sheetId, label: "morning" },
    { id: "4f00aa10-2222-4222-8222-222222222222", label: "afternoon" },
  ];

  test("resolveAttendanceSheetCode finds an exact code", () => {
    expect(resolveAttendanceSheetCode("91C2-05A3", sheets)).toBe(sheets[0]);
    expect(resolveAttendanceSheetCode("4f00 aa10", sheets)).toBe(sheets[1]);
    expect(resolveAttendanceSheetCode("9IC2-O5A3", sheets)).toBe(sheets[0]);
  });

  test("resolveAttendanceSheetCode accepts one misread character when only one sheet is that close", () => {
    expect(resolveAttendanceSheetCode("91C2-05A8", sheets)).toBe(sheets[0]);
    expect(resolveAttendanceSheetCode("4F00-AA1B", sheets)).toBe(sheets[1]);
  });

  test("resolveAttendanceSheetCode refuses a code that is one character from two sheets", () => {
    const close = [
      { id: "91c205a1-1111-4111-8111-111111111111" },
      { id: "91c205a2-2222-4222-8222-222222222222" },
    ];
    expect(resolveAttendanceSheetCode("91C2-05A3", close)).toBeNull();
    // An exact match still wins over a near neighbour.
    expect(resolveAttendanceSheetCode("91C2-05A1", close)).toBe(close[0]);
  });

  test("resolveAttendanceSheetCode refuses two sheets that print the same code", () => {
    const twins = [
      { id: "91c205a3-1111-4111-8111-111111111111" },
      { id: "91c205a3-2222-4222-8222-222222222222" },
    ];
    expect(resolveAttendanceSheetCode("91C2-05A3", twins)).toBeNull();
  });

  test("resolveAttendanceSheetCode returns null for distant, unreadable or missing codes", () => {
    expect(resolveAttendanceSheetCode("91C2-05B8", sheets)).toBeNull();
    expect(resolveAttendanceSheetCode("0000-0000", sheets)).toBeNull();
    expect(resolveAttendanceSheetCode("not a code", sheets)).toBeNull();
    expect(resolveAttendanceSheetCode("", sheets)).toBeNull();
    expect(resolveAttendanceSheetCode(null, sheets)).toBeNull();
    expect(resolveAttendanceSheetCode(undefined, sheets)).toBeNull();
    expect(resolveAttendanceSheetCode("91C2-05A3", [])).toBeNull();
  });
});
