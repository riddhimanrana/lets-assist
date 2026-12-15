import { createHash } from "node:crypto";
import { certificateToDashboardExport } from "../../lib/certificates/dashboard-export";

// This exercises the same projection as the volunteer's CSV preview. Keep the
// input stable across builds and compare the result digest before timings.
const zones = [
  "America/Los_Angeles",
  "America/New_York",
  "Asia/Kolkata",
  "UTC",
];
const fixtures = Array.from({ length: 1_000 }, (_, i) => {
  const start = Date.UTC(2026, 0, 1, 1, i * 527);
  return {
    id: String(i),
    type: i % 4 === 0 ? "self-reported" : "verified",
    project_title: "Community service " + i,
    event_start: new Date(start).toISOString(),
    event_end: new Date(start + 5_400_000).toISOString(),
    issued_at: new Date(start + 86_400_000).toISOString(),
    credited_minutes: 90,
    projects: { project_timezone: zones[i % zones.length] },
  };
});

function measure() {
  const start = performance.now();
  const rows = fixtures.map((item) =>
    certificateToDashboardExport(item, "demo@example.test"),
  );
  return {
    ms: performance.now() - start,
    hash: createHash("sha256").update(JSON.stringify(rows)).digest("hex"),
  };
}
const { hash } = measure();
const timings = Array.from({ length: 7 }, () => {
  const sample = measure();
  if (sample.hash !== hash)
    throw new Error("Certificate export changed across runs.");
  return sample.ms;
}).sort((a, b) => a - b);
console.log(
  JSON.stringify({
    records: fixtures.length,
    hash,
    medianMs: +timings[3].toFixed(2),
    timingsMs: timings.map((ms) => +ms.toFixed(2)),
  }),
);
