import type {
  OrganizationPluginDataAccessDeclaration,
  OrganizationPluginStorageAccessDeclaration,
} from "@/types";

const ACCESS_LABELS = {
  "server-only": "Server only",
  "rls-client": "Signed-in access with row permissions",
  "public-read-model": "Public view",
  rpc: "Database operation",
  "background-job": "Background task",
  "public-read": "Public files",
  "authenticated-read": "Signed-in users",
  "staff-only": "Staff only",
} as const;

/** Show what is accessed and why, without leaking internal paths or relation names. */
export function describePluginDataAccess({
  dataAccess = [],
  storageAccess = [],
  dataScope,
}: {
  dataAccess?: OrganizationPluginDataAccessDeclaration[];
  storageAccess?: OrganizationPluginStorageAccessDeclaration[];
  dataScope?: string[];
}) {
  const descriptions = new Set<string>();
  for (const entry of [...dataAccess, ...storageAccess]) {
    const labels: string[] = [ACCESS_LABELS[entry.access]];
    if ("containsPersonalData" in entry && entry.containsPersonalData)
      labels.push("personal data");
    if ("containsSensitiveData" in entry && entry.containsSensitiveData)
      labels.push("sensitive data");
    descriptions.add(`${entry.purpose.trim()} (${labels.join(", ")})`);
  }
  if (!dataAccess.length && dataScope?.length)
    descriptions.add(
      "Additional data access is declared. Ask support for the details before installing.",
    );
  return [...descriptions];
}
