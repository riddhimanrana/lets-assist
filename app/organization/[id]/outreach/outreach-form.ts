import type { OutreachAudience } from "@/lib/organization/outreach/types";
export type { OutreachAudience } from "@/lib/organization/outreach/types";

export function outreachData(
  organizationId: string,
  fields: Record<string, string> = {},
  audiences: OutreachAudience[] = [],
) {
  const form = new FormData();
  form.set("organizationId", organizationId);
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  for (const audience of audiences) form.append("audience", audience);
  return form;
}

export type OutreachProject = { id: string; title: string; visibility: string };
