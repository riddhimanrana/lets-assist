// Shared harness for the attendance sheet fixtures. Importing it replaces React
// hooks and the Server Action, so only fixtures run in a child process may
// import it.
import assert from "node:assert/strict";
import { mock } from "bun:test";
import * as React from "react";
import type {
  AttendanceGroupField,
  AttendancePrintRow,
  AttendancePrintSession,
  AttendancePrintSheet,
  AttendanceRosterPreview,
} from "@/lib/attendance/print-types";
import type { AttendanceSheetOptions } from "@/lib/attendance/sheet-layout";
import type { PrintableSheet } from "./PrintableAttendanceSheets";

let states: unknown[] = [];
let cursor = 0;
let effects: Array<() => unknown> = [];
mock.module("react", () => ({
  ...React,
  useEffect: (effect: () => unknown) => {
    effects.push(effect);
  },
  useMemo: (compute: () => unknown) => compute(),
  useRef: (value: unknown) => ({ current: value }),
  useState: (initial: unknown) => {
    const index = cursor++;
    if (!(index in states))
      states[index] = typeof initial === "function" ? initial() : initial;
    return [
      states[index],
      (value: unknown) => {
        states[index] =
          typeof value === "function" ? value(states[index]) : value;
      },
    ];
  },
}));
mock.module("@/hooks/useHydrated", () => ({
  useHydrated: () => harness.hydrated,
}));

const projectId = "a1100000-0000-4000-8000-000000000001";
const sheetIds: Record<string, string> = {
  oneTime: "a1400000-0000-4000-8000-000000000001",
  morning: "b2500000-0000-4000-8000-000000000002",
  afternoon: "c3600000-0000-4000-8000-000000000003",
};
const requests: Array<Record<string, unknown>> = [];
/** Rows the server snapshots for each prepared session. */
const preparedRows: Record<string, AttendancePrintRow[]> = {};
mock.module("./actions", () => ({
  createAttendancePrintSheets: async (input: {
    scheduleIds: string[];
  }): Promise<{ sheets: AttendancePrintSheet[] } | { error: string }> => {
    requests.push(input);
    if (harness.loseResponse) throw new Error("Transport response lost");
    if (harness.fail) return { error: "Read temporarily failed" };
    return {
      sheets: input.scheduleIds.map((id) => ({
        sheetReference: sheetIds[id],
        projectTitle: "Fictional project",
        sessionLabel: `${id} session`,
        timezone: "UTC",
        startsAt: "2020-09-18T09:00:00Z",
        endsAt: "2020-09-18T12:00:00Z",
        rows: preparedRows[id] ?? [],
      })),
    };
  },
}));

Object.assign(globalThis, {
  window: {
    location: { origin: "https://app.example.test" },
    print: () => {
      harness.prints += 1;
    },
  },
  requestAnimationFrame: (callback: (time: number) => void) => {
    callback(0);
    return 1;
  },
  cancelAnimationFrame: () => {},
});

const { AttendanceSheetClient } = await import("./AttendanceSheetClient");

const session = (id: string, hour = 9): AttendancePrintSession => ({
  id,
  label: `${id} session`,
  startsAt: Date.parse(`2020-09-18T${String(hour).padStart(2, "0")}:00:00Z`),
  endsAt: Date.parse(`2020-09-18T${String(hour + 3).padStart(2, "0")}:00:00Z`),
});
const person = (name: string, groups: Record<string, string> = {}) => ({
  name,
  groups,
});
const signupRow = (
  rowNumber: number,
  name: string,
  group?: string,
): AttendancePrintRow => ({
  rowReference: rowNumber.toString(16).padStart(12, "0"),
  rowNumber,
  rowKind: "signup",
  name,
  ...(group === undefined ? {} : { group }),
});

/** What the page is given, and switches a scenario sets or reads. */
const harness = {
  hydrated: true,
  fail: false,
  loseResponse: false,
  prints: 0,
  sessions: [session("oneTime")] as AttendancePrintSession[],
  roster: {
    oneTime: [
      person("Maya Rivera"),
      person("Alex Abbott"),
      person("Sam Stone"),
    ],
  } as AttendanceRosterPreview,
  groupFields: [] as AttendanceGroupField[],
};

type Element = { props: Record<string, unknown> };
let elements: Element[] = [];
/** Render, then run effects until the hook state settles, as React would. */
function render() {
  for (let pass = 0; pass < 5; pass += 1) {
    cursor = 0;
    effects = [];
    elements = [];
    const tree = AttendanceSheetClient({
      projectId,
      projectTitle: "Fictional project",
      timezone: "UTC",
      sessions: harness.sessions,
      roster: harness.roster,
      groupFields: harness.groupFields,
    });
    const visit = (value: unknown) => {
      if (Array.isArray(value)) return value.forEach(visit);
      if (!value || typeof value !== "object" || !("props" in value)) return;
      const element = value as Element;
      elements.push(element);
      Object.values(element.props).forEach(visit);
    };
    visit(tree);
    const before = JSON.stringify(states);
    for (const effect of effects) effect();
    if (JSON.stringify(states) === before) return;
  }
  throw new Error("Hook state did not settle");
}
function find(predicate: (props: Record<string, unknown>) => boolean) {
  return elements.find(({ props }) => predicate(props));
}
function printButton() {
  const button = find(
    (props) =>
      typeof props.onClick === "function" &&
      Array.isArray(props.children) &&
      typeof props.children[1] === "string",
  );
  assert.ok(button, "Missing print button");
  return {
    label: (button.props.children as unknown[])[1] as string,
    disabled: button.props.disabled as boolean,
    click: async () => {
      await (button.props.onClick as () => Promise<void>)();
      render();
    },
  };
}
type PanelProps = {
  disabled: boolean;
  selected: string[];
  sessionCounts: Record<string, number>;
  groupFieldKey: string;
  options: AttendanceSheetOptions;
  onSelectedChange: (selected: string[]) => void;
  onGroupFieldChange: (key: string) => void;
  onOptionsChange: (patch: Partial<AttendanceSheetOptions>) => void;
};
function panel() {
  const element = find((props) => typeof props.onOptionsChange === "function");
  assert.ok(element, "Missing sheet options panel");
  return element.props as unknown as PanelProps;
}
function changeOptions(patch: Partial<AttendanceSheetOptions>) {
  panel().onOptionsChange(patch);
  render();
}
function printable() {
  const element = find((props) => Array.isArray(props.sheets));
  return {
    sheets: (element?.props.sheets ?? []) as PrintableSheet[],
    options: element?.props.options as AttendanceSheetOptions | undefined,
  };
}
const prepared = () =>
  find((props) => "data-prepared" in props)!.props["data-prepared"];
const status = () =>
  find((props) => props.role === "status")!.props.children as string;
const errorText = () => {
  const alert = find((props) => props.role === "alert");
  return alert
    ? ((alert.props.children as Element).props.children as string)
    : null;
};
const hasText = (text: string) =>
  elements.some(({ props }) =>
    [props.children]
      .flat()
      .some((child) => typeof child === "string" && child.includes(text)),
  );
const badge = () =>
  hasText("Ready to print")
    ? "Ready to print"
    : hasText("Not printed yet")
      ? "Not printed yet"
      : null;
const pageRule = () =>
  find(
    (props) =>
      typeof props.children === "string" && props.children.startsWith("@page"),
  )!.props.children as string;
const titles = (sheet: PrintableSheet) =>
  sheet.layout.pages.flatMap((page) => page.blocks.map((block) => block.title));
const names = (sheet: PrintableSheet) =>
  sheet.layout.pages.flatMap((page) =>
    page.blocks.flatMap((block) =>
      block.lines
        .filter((line) => line.kind === "name")
        .map((line) => line.name),
    ),
  );
/** Forget all hook state, as if the page had been opened afresh. */
function remount() {
  states = [];
}

export {
  badge,
  changeOptions,
  errorText,
  find,
  harness,
  hasText,
  names,
  pageRule,
  panel,
  person,
  prepared,
  preparedRows,
  printButton,
  printable,
  projectId,
  remount,
  render,
  requests,
  session,
  sheetIds,
  signupRow,
  status,
  titles,
};
