import type { AttendanceGroupOption } from "./print-types";

/**
 * Pure layout for printable attendance sheets.
 *
 * The same function lays out the on-screen preview and the printed pages, so
 * what an organizer sees is what the printer produces. Every measurement is in
 * millimetres and deliberately conservative: a row that spills onto another
 * sheet of paper breaks the page code, the page count, and the scan.
 */

export type AttendanceSheetStyle = "roster" | "blank";
export type AttendanceSheetSort = "last_name" | "first_name";
export type AttendanceSheetDensity = "comfortable" | "compact";
export type AttendanceSheetPaper = "letter" | "a4";

export interface AttendanceSheetOptions {
  /** Pre-printed names, or empty lines people fill in themselves. */
  style: AttendanceSheetStyle;
  sort: AttendanceSheetSort;
  /** Print each group (for example Students and Adults) as its own list. */
  grouped: boolean;
  /** Roster style: empty lines printed after each list for walk-ins. */
  walkInLines: number;
  /** Blank style: how many pages of empty lines to print. */
  blankPages: number;
  density: AttendanceSheetDensity;
  /** A second in/out pair for people who leave and come back. */
  secondVisit: boolean;
  /** Empty lines ask for an email so walk-ins can receive a certificate. */
  emailColumn: boolean;
  paper: AttendanceSheetPaper;
}

export const DEFAULT_ATTENDANCE_SHEET_OPTIONS: AttendanceSheetOptions = {
  style: "roster",
  sort: "last_name",
  grouped: false,
  walkInLines: 10,
  blankPages: 2,
  density: "compact",
  secondVisit: false,
  emailColumn: false,
  paper: "letter",
};

export const ATTENDANCE_SHEET_LIMITS = {
  walkInLines: { min: 0, max: 100 },
  blankPages: { min: 1, max: 40 },
} as const;

export interface AttendanceSheetPerson {
  name: string;
  /** Empty when the person has no group. */
  group?: string;
}

export interface AttendanceSheetLine {
  /** Printed line number, unique and sequential across the whole sheet. */
  number: number;
  kind: "name" | "blank";
  /** Display name for a pre-printed line; empty for a blank line. */
  name: string;
}

export interface AttendanceSheetBlock {
  kind: "name" | "blank";
  /** Heading printed above the block, or null when the block continues. */
  title: string | null;
  hint: string | null;
  lines: AttendanceSheetLine[];
}

export interface AttendanceSheetPage {
  pageNumber: number;
  pageCount: number;
  blocks: AttendanceSheetBlock[];
}

export interface AttendanceSheetLayout {
  pages: AttendanceSheetPage[];
  nameLines: number;
  blankLines: number;
  rowsPerPage: number;
}

/** Page geometry in millimetres. Keep in step with attendance-sheet/print.css. */
export const ATTENDANCE_SHEET_GEOMETRY = {
  marginMm: 10,
  headerMm: 34,
  footerMm: 9,
  /** Breathing room so rounding in a print engine never forces a spill. */
  slackMm: 6,
  blockTitleMm: 7,
  tableHeadMm: 7.5,
  blockGapMm: 3,
  rowMm: { comfortable: 10.4, compact: 8 },
  paperHeightMm: { letter: 279.4, a4: 297 },
  paperWidthMm: { letter: 215.9, a4: 210 },
} as const;

const NAME_SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv", "v"]);

function nameTokens(name: string) {
  return name.trim().split(/\s+/).filter(Boolean);
}

/** Split a full name into given names and a family name, ignoring suffixes. */
export function splitDisplayName(name: string): {
  given: string;
  family: string;
} {
  const tokens = nameTokens(name);
  if (tokens.length < 2) return { given: tokens.join(" "), family: "" };
  let familyIndex = tokens.length - 1;
  while (
    familyIndex > 1 &&
    NAME_SUFFIXES.has(tokens[familyIndex].toLowerCase().replace(/\./g, ""))
  )
    familyIndex -= 1;
  return {
    given: [
      ...tokens.slice(0, familyIndex),
      ...tokens.slice(familyIndex + 1),
    ].join(" "),
    family: tokens[familyIndex],
  };
}

/** "Rivera, Maya" when sorted by family name; the name as written otherwise. */
export function sheetDisplayName(name: string, sort: AttendanceSheetSort) {
  const clean = nameTokens(name).join(" ");
  if (sort !== "last_name") return clean;
  const { given, family } = splitDisplayName(clean);
  return family ? `${family}, ${given}` : clean;
}

function sortKey(name: string, sort: AttendanceSheetSort) {
  const clean = nameTokens(name).join(" ").toLowerCase();
  if (sort !== "last_name") return clean;
  const { given, family } = splitDisplayName(clean);
  return family ? `${family} ${given}` : clean;
}

const collator = new Intl.Collator("en", {
  sensitivity: "base",
  numeric: true,
});

function sortPeople(
  people: AttendanceSheetPerson[],
  sort: AttendanceSheetSort,
) {
  return people
    .map((person, index) => ({
      person,
      index,
      key: sortKey(person.name, sort),
    }))
    .sort((a, b) => collator.compare(a.key, b.key) || a.index - b.index)
    .map((entry) => entry.person);
}

function groupValue(raw: string | undefined, known: ReadonlySet<string>) {
  const value = raw ?? "";
  return known.has(value) ? value : value.trim();
}

/** Bound the printed heading while keeping identifying suffixes on long options. */
function printGroupHeading(label: string) {
  const letters = Array.from(label.trim());
  return letters.length <= 40
    ? letters.join("")
    : letters.slice(0, 24).join("").trimEnd() +
        "…" +
        letters.slice(-15).join("").trimStart();
}

/**
 * Distinct group values in print order. `preferred` is the order the organizer
 * defined (the signup question's options); anything else follows alphabetically
 * and people without a group come last.
 */
export function sheetGroups(
  people: AttendanceSheetPerson[],
  preferred: Iterable<string> = [],
): string[] {
  const known = new Set(preferred);
  const present = new Set(
    people.map((person) => groupValue(person.group, known)),
  );
  const ungrouped = present.delete("");
  const ordered = [...known].filter((value) => present.delete(value));
  return [
    ...ordered,
    ...[...present].sort(collator.compare),
    ...(ungrouped ? [""] : []),
  ];
}

function bodyHeightMm(paper: AttendanceSheetPaper) {
  const g = ATTENDANCE_SHEET_GEOMETRY;
  return (
    g.paperHeightMm[paper] -
    2 * g.marginMm -
    g.headerMm -
    g.footerMm -
    g.slackMm
  );
}

/** Lines that fit on a page holding one untitled block. */
export function sheetRowsPerPage(
  options: Pick<AttendanceSheetOptions, "paper" | "density">,
) {
  const g = ATTENDANCE_SHEET_GEOMETRY;
  return Math.floor(
    (bodyHeightMm(options.paper) - g.tableHeadMm) / g.rowMm[options.density],
  );
}

interface PendingBlock {
  kind: "name" | "blank";
  title: string | null;
  hint: string | null;
  names: string[];
  count: number;
  startOnNewPage: boolean;
}

const MIN_ROWS_TO_START_BLOCK = 3;

export function layoutAttendanceSheet(
  people: AttendanceSheetPerson[],
  options: AttendanceSheetOptions,
  preferredGroups: ReadonlyArray<string | AttendanceGroupOption> = [],
): AttendanceSheetLayout {
  const g = ATTENDANCE_SHEET_GEOMETRY;
  const rowMm = g.rowMm[options.density];
  const pageBody = bodyHeightMm(options.paper);
  const rowsPerPage = sheetRowsPerPage(options);
  const walkInHint = options.emailColumn
    ? "Print your name and email, then write your times."
    : "Print your name, then write your times.";

  const pending: PendingBlock[] = [];
  if (options.style === "blank") {
    pending.push({
      kind: "blank",
      title: null,
      hint: null,
      names: [],
      count:
        Math.min(
          Math.max(options.blankPages, ATTENDANCE_SHEET_LIMITS.blankPages.min),
          ATTENDANCE_SHEET_LIMITS.blankPages.max,
        ) * rowsPerPage,
      startOnNewPage: false,
    });
  } else {
    const walkIns = Math.min(
      Math.max(options.walkInLines, ATTENDANCE_SHEET_LIMITS.walkInLines.min),
      ATTENDANCE_SHEET_LIMITS.walkInLines.max,
    );
    const labels = new Map(
      preferredGroups.map((option) =>
        typeof option === "string"
          ? ([option, option] as const)
          : ([option.value, option.label] as const),
      ),
    );
    const values = new Set(labels.keys());
    const groups = options.grouped ? sheetGroups(people, values) : [];
    const useGroups = groups.length > 1;
    const lists: { label: string; people: AttendanceSheetPerson[] }[] = [];
    if (useGroups) {
      const buckets = new Map<string, AttendanceSheetPerson[]>();
      for (const value of groups) {
        const members: AttendanceSheetPerson[] = [];
        buckets.set(value, members);
        lists.push({
          label: printGroupHeading(labels.get(value) ?? value) || "Other",
          people: members,
        });
      }
      for (const person of people) {
        const value = groupValue(person.group, values);
        buckets.get(value)!.push(person);
      }
    } else {
      lists.push({ label: "", people });
    }
    for (const list of lists) {
      const sorted = sortPeople(list.people, options.sort);
      if (sorted.length > 0)
        pending.push({
          kind: "name",
          title: useGroups ? `${list.label} · ${sorted.length}` : null,
          hint: useGroups ? "Find your name, then write your times." : null,
          names: sorted.map((person) =>
            sheetDisplayName(person.name, options.sort),
          ),
          count: sorted.length,
          startOnNewPage: useGroups,
        });
      if (walkIns > 0)
        pending.push({
          kind: "blank",
          title: useGroups
            ? `${list.label} not on the list`
            : sorted.length > 0
              ? "Not on the list?"
              : null,
          hint: walkInHint,
          names: [],
          count: walkIns,
          startOnNewPage: false,
        });
    }
  }

  const pages: AttendanceSheetBlock[][] = [[]];
  let remaining = pageBody;
  let number = 0;
  const newPage = () => {
    pages.push([]);
    remaining = pageBody;
  };
  for (const block of pending) {
    if (block.count === 0) continue;
    if (block.startOnNewPage && pages[pages.length - 1].length > 0) newPage();
    let placed = 0;
    while (placed < block.count) {
      const continuing = placed > 0;
      const pageHasBlocks = pages[pages.length - 1].length > 0;
      const title = continuing ? null : block.title;
      const chrome =
        (pageHasBlocks ? g.blockGapMm : 0) +
        (title || (!continuing && block.hint) ? g.blockTitleMm : 0) +
        g.tableHeadMm;
      const fits = Math.floor((remaining - chrome) / rowMm);
      if (
        fits < Math.min(MIN_ROWS_TO_START_BLOCK, block.count - placed) &&
        pageHasBlocks
      ) {
        newPage();
        continue;
      }
      const take = Math.max(1, Math.min(fits, block.count - placed));
      const lines: AttendanceSheetLine[] = [];
      for (let index = 0; index < take; index += 1) {
        number += 1;
        lines.push({
          number,
          kind: block.kind,
          name: block.kind === "name" ? block.names[placed + index] : "",
        });
      }
      pages[pages.length - 1].push({
        kind: block.kind,
        title,
        hint: continuing ? null : block.hint,
        lines,
      });
      placed += take;
      remaining -= chrome + take * rowMm;
      if (placed < block.count) newPage();
    }
  }

  const filled = pages.filter((blocks) => blocks.length > 0);
  const result = (filled.length > 0 ? filled : [[]]).map(
    (blocks, index, all) => ({
      pageNumber: index + 1,
      pageCount: all.length,
      blocks,
    }),
  );
  const count = (kind: "name" | "blank") =>
    result.reduce(
      (total, page) =>
        total +
        page.blocks.reduce(
          (sum, block) => sum + (block.kind === kind ? block.lines.length : 0),
          0,
        ),
      0,
    );
  return {
    pages: result,
    nameLines: count("name"),
    blankLines: count("blank"),
    rowsPerPage,
  };
}

/**
 * Short human-readable code printed on every page. It is the first eight hex
 * digits of the sheet id, so no extra column is needed to find the sheet again.
 * It identifies a roster snapshot and never authorizes access.
 */
export function attendanceSheetCode(sheetId: string): string {
  const hex = sheetId
    .replace(/[^0-9a-f]/gi, "")
    .slice(0, 8)
    .toUpperCase();
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}`;
}

const CODE_CONFUSIONS: Record<string, string> = {
  O: "0",
  Q: "0",
  I: "1",
  L: "1",
  Z: "2",
  S: "5",
  G: "6",
};

const CYRILLIC_LOOKALIKES: Record<string, string> = {
  А: "A",
  В: "B",
  С: "C",
  Е: "E",
  О: "0",
  З: "3",
};

/** Normalize a transcribed sheet code to eight hex digits, or null. */
export function normalizeAttendanceSheetCode(
  value: string | null | undefined,
): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value
    .toUpperCase()
    // Vision models sometimes answer with Cyrillic look-alikes.
    .replace(/[АВСЕОЗ]/g, (letter) => CYRILLIC_LOOKALIKES[letter] ?? letter)
    .replace(/[^0-9A-Z]/g, "")
    .replace(/[OQILZSG]/g, (letter) => CODE_CONFUSIONS[letter] ?? letter);
  return /^[0-9A-F]{8}$/.test(cleaned) ? cleaned : null;
}

/**
 * Find the sheet a transcribed code refers to. An exact match wins; otherwise
 * a single sheet within one misread character is accepted, because one
 * handwriting-free printed code rarely loses more than a character to glare.
 */
export function resolveAttendanceSheetCode<T extends { id: string }>(
  code: string | null | undefined,
  sheets: T[],
): T | null {
  const normalized = normalizeAttendanceSheetCode(code);
  if (!normalized) return null;
  const withCodes = sheets.map((sheet) => ({
    sheet,
    code: attendanceSheetCode(sheet.id).replace("-", ""),
  }));
  const exact = withCodes.filter((entry) => entry.code === normalized);
  if (exact.length === 1) return exact[0].sheet;
  if (exact.length > 1) return null;
  const near = withCodes.filter((entry) => {
    let differences = 0;
    for (let index = 0; index < 8; index += 1)
      if (entry.code[index] !== normalized[index]) differences += 1;
    return differences === 1;
  });
  return near.length === 1 ? near[0].sheet : null;
}
