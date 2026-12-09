export const outreachAudiences = ["members", "attendees", "contacts"] as const;
export type OutreachAudience = (typeof outreachAudiences)[number];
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
