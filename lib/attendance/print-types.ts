export type AttendancePrintSession = {
  id: string;
  label: string;
  startsAt: number;
  endsAt: number;
};

export type AttendancePrintRow = {
  rowReference: string;
  rowNumber: number;
  rowKind: "signup" | "walk_in" | "continuation";
  name: string;
  /** Option value for the organizer's chosen grouping question, when there is one. */
  group?: string;
};

export type AttendancePrintSheet = {
  sheetReference: string;
  projectTitle: string;
  sessionLabel: string;
  timezone: string;
  startsAt: string;
  endsAt: string;
  rows: AttendancePrintRow[];
};

/** A signup-form question whose answer can split the roster into lists. */
export type AttendanceGroupOption = { value: string; label: string };

export type AttendanceGroupField = {
  key: string;
  label: string;
  /** Stable values and display labels in form order. */
  options: AttendanceGroupOption[];
};

/** Names shown in the live preview before a sheet is prepared. */
export type AttendanceRosterPreview = Record<
  string,
  Array<{ name: string; groups: Record<string, string> }>
>;
