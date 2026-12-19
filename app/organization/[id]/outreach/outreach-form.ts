import type { OutreachAudience } from "@/lib/organization/outreach/types";
export type {
  OutreachAudience,
  OutreachProject,
} from "@/lib/organization/outreach/types";

export type OutreachScope = {
  organizationId: string;
  expectedAccountId: string;
};

export function adminOutreachData(
  scope: OutreachScope,
  fields: Record<string, string> = {},
  audiences: OutreachAudience[] = [],
) {
  return outreachData(
    scope.organizationId,
    { ...fields, expectedAccountId: scope.expectedAccountId },
    audiences,
  );
}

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
