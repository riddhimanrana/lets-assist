/** Public directories count consented listings. Only internal rosters count every seat. */
export function formatMemberCount(
  count: number | null,
  scope: "directory" | "roster",
) {
  if (count === null) return "Members private";
  const noun = count === 1 ? "member" : "members";
  if (scope === "directory" && count === 0) return "No public listings";
  return `${count.toLocaleString("en-US")} ${scope === "directory" ? "listed " : ""}${noun}`;
}
