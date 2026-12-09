export const PROJECT_EMAIL_AUDIENCES = [
  { value: "members", label: "Current members" },
  { value: "attendees", label: "Previous attendees" },
  { value: "contacts", label: "Imported contact list" },
] as const;

export type ProjectEmailAudience =
  (typeof PROJECT_EMAIL_AUDIENCES)[number]["value"];

export function projectEmailAudiences(raw: unknown): ProjectEmailAudience[] {
  const values = Array.isArray(raw) ? raw : [raw];
  return PROJECT_EMAIL_AUDIENCES.map(({ value }) => value).filter((value) =>
    values.includes(value),
  );
}

/** The publishing account scopes any preselection when a retry returns an existing project. */
export function publishedProjectHref(
  projectId: string,
  organizationId?: string | null,
  audiences?: unknown,
) {
  const projectPath = `/projects/${encodeURIComponent(projectId)}`;
  if (!organizationId) return projectPath;
  const query = new URLSearchParams({ org: organizationId });
  for (const value of projectEmailAudiences(audiences))
    query.append("audience", value);
  return `${projectPath}/published?${query}`;
}
