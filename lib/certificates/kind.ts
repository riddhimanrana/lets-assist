import { certificateExportType } from "./csv";

export type RecordKind = "certified" | "participation" | "personal" | "unknown";

// Old platform records can have a missing or legacy type. A flag on its own
// never upgrades a personal record or one with an unrecognized source.
export function certificateKind(cert: {
  type?: string | null;
  is_certified?: boolean | null;
}): RecordKind {
  if (cert.type === "self-reported") return "personal";
  if (certificateExportType(cert.type) !== "platform") return "unknown";
  return cert.is_certified === true ? "certified" : "participation";
}
