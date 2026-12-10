import {
  PROJECT_EMAIL_AUDIENCES,
  type ProjectEmailAudience,
} from "@/lib/projects/outreach";

export const outreachAudiences = PROJECT_EMAIL_AUDIENCES.map(
  ({ value }) => value,
);
export type OutreachAudience = ProjectEmailAudience;
export type OutreachProject = { id: string; title: string; visibility: string };

export type OutreachResult<T> =
  { ok: true; data: T } | { ok: false; error: string };

export interface OutreachImportPreview {
  importId: string;
  validCount: number;
  duplicateCount: number;
  invalidCount: number;
  sample: string[];
}

export interface OutreachDraft {
  campaignId: string;
  recipientCount: number;
  subject: string;
  body: string;
}

export interface OutreachCampaign {
  campaignId: string;
  projectId: string | null;
  subject: string;
  createdAt: string;
  status: "draft" | "queued";
  recipientCount: number;
  queuedCount: number;
  acceptedCount: number;
  deliveredCount: number;
  suppressedCount: number;
  failedCount: number;
  unknownCount: number;
}
