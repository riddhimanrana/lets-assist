import { expect, test } from "bun:test";
import { certificateCsv } from "@/lib/certificates/dashboard-export";
import { parseCsv } from "@/lib/certificates/csv";
import {
  certificatePreview,
  initialFilters,
  matchingCertificates,
  rangeError,
  serviceTotals,
  type Certificate,
} from "./certificate-hours";

const entry: Certificate = {
  id: "cert-a",
  type: "verified",
  project_title: "=Café cleanup",
  creator_name: "Fictional organizer",
  organization_name: "River group",
  is_certified: true,
  event_start: "2026-03-07T15:30:00Z",
  event_end: "2026-03-07T17:30:00Z",
  event_timezone: "Asia/Tokyo",
  credited_minutes: 25,
  volunteer_email: "person@local.test",
  volunteer_name: "Fictional volunteer",
  issued_at: "2026-04-01T21:00:00Z",
  project_location: "Park",
  check_in_method: "manual",
  projects: { project_timezone: null },
};
const a = certificatePreview(entry);
const b = certificatePreview({
  ...entry,
  id: "cert-b",
  type: "self-reported",
  is_certified: false,
  credited_minutes: 0,
  project_title: "Orchard",
  issued_at: "2026-04-02T01:30:00Z",
  projects: { project_timezone: "America/Los_Angeles" },
});

test("filtering follows the local start of service, including inclusive and open-ended ranges", () => {
  expect(a.dateLabel).toBe("Mar 8, 2026");
  expect(b.dateLabel).toBe("Mar 7, 2026");
  const range = {
    ...initialFilters,
    period: "custom" as const,
    start: "2026-03-08",
  };
  expect(matchingCertificates([a, b], range, "date", "desc")).toEqual([a]);
  expect(
    matchingCertificates(
      [a, b],
      { ...range, end: "2026-03-08", search: "cafe" },
      "date",
      "desc",
    ),
  ).toEqual([a]);
  expect(
    matchingCertificates(
      [a, b],
      { ...range, start: "", end: "2026-03-07" },
      "date",
      "desc",
    ),
  ).toEqual([b]);
  expect(rangeError({ ...range, start: "" })).toBeTruthy();
  expect(rangeError({ ...range, end: "2026-03-07" })).toBeTruthy();
  expect(
    matchingCertificates(
      [a, b],
      { ...range, end: "2026-03-07" },
      "hours",
      "asc",
    ),
  ).toEqual([]);
});

test("service, issue date, title and credited duration sorts are independent and stable", () => {
  expect(matchingCertificates([b, a], initialFilters, "date", "desc")).toEqual([
    a,
    b,
  ]);
  expect(
    matchingCertificates([a, b], initialFilters, "issued", "desc"),
  ).toEqual([b, a]);
  expect(matchingCertificates([a, b], initialFilters, "hours", "asc")).toEqual([
    b,
    a,
  ]);
  expect(matchingCertificates([b, a], initialFilters, "name", "asc")).toEqual([
    a,
    b,
  ]);
  expect(
    matchingCertificates(
      [b, a],
      { ...initialFilters, kind: "certified" },
      "date",
      "desc",
    ),
  ).toEqual([a]);
  expect(
    matchingCertificates(
      [b, a],
      { ...initialFilters, kind: "personal" },
      "date",
      "desc",
    ),
  ).toEqual([b]);
  expect(a.minutes).toBe(25);
  expect(b.minutes).toBe(0);
  expect(certificatePreview({ ...entry, type: "unrelated" }).kind).toBe(
    "unknown",
  );
  expect(certificatePreview({ ...entry, is_certified: false }).kind).toBe(
    "participation",
  );
});

test("rolling months use project-local calendar days and never include future dates", () => {
  const filter = { ...initialFilters, period: "6months" as const };
  expect(
    matchingCertificates(
      [a, b],
      filter,
      "date",
      "desc",
      new Date("2026-09-07T15:45:00Z"),
    ),
  ).toEqual([a, b]);
  expect(
    matchingCertificates(
      [a, b],
      filter,
      "date",
      "desc",
      new Date("2026-09-08T16:00:00Z"),
    ),
  ).toEqual([]);
  expect(
    matchingCertificates(
      [a, b],
      filter,
      "date",
      "desc",
      new Date("2026-03-01T00:00:00Z"),
    ),
  ).toEqual([]);
});

test("both CSV entry points use the checker format, canonical minutes, formula protection and selected order", () => {
  const [header, personal, certified] = parseCsv(
    certificateCsv([b, a], "me@local.test"),
  );
  expect(header).toHaveLength(14);
  expect([personal[0], certified[0]]).toEqual(["cert-b", "cert-a"]);
  expect(personal[8]).toBe("0");
  expect(certified[1]).toBe("'=Café cleanup");
  expect(certified[8]).toBe(String(25 / 60));
  expect(certified[6]).toStartWith("2026-03-08 ");
  expect(certified[13]).toBe("2026-04-02");
  expect(personal[5]).toBe("self-reported");
  expect(certified[5]).toBe("platform");
  const legacy = certificatePreview({
    ...entry,
    credited_minutes: null,
    event_end: "2026-03-07T15:47:00Z",
  });
  expect(legacy.minutes).toBe(17);
  expect(parseCsv(certificateCsv([legacy], "me@local.test"))[1][8]).toBe("0.3");
});

test("unrecognized and self-reported records cannot inflate certified or participation hours", () => {
  const other = certificatePreview({ ...entry, type: "import-not-reviewed" });
  const personal = certificatePreview({ ...entry, type: "self-reported" });
  const participation = certificatePreview({ ...entry, is_certified: false });
  expect(serviceTotals([other, personal, a, participation])).toEqual({
    total: 100,
    certified: 25,
    personal: 25,
    participation: 25,
    unknown: 25,
  });
  expect(
    matchingCertificates(
      [a, other],
      { ...initialFilters, kind: "unknown" },
      "date",
      "asc",
    ),
  ).toEqual([other]);
  const rows = parseCsv(
    certificateCsv([other, personal, a], "viewer@local.test"),
  );
  expect(rows.slice(1).map((row) => row.slice(4, 6))).toEqual([
    ["Participated", "self-reported"],
    ["Participated", "self-reported"],
    ["Certified", "platform"],
  ]);
});
