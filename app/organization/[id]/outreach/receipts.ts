import { z } from "zod";

const count = z.int().min(0).max(10_000);
export const eligible = z.object({ recipientCount: count });
export const announcement = eligible.extend({
  campaignId: z.uuid(),
  subject: z.string().min(1).max(320),
  body: z.string().min(1).max(8_000),
});
export const queueReceipt = z.object({
  campaignId: z.uuid(),
  queuedCount: count,
});
export const importPreview = z.object({ importId: z.uuid() });
export const importReceipt = z.object({ importedCount: count.max(2_000) });
export const projects = z.object({
  more: z.boolean(),
  projects: z
    .array(
      z.object({
        id: z.uuid(),
        title: z.string(),
        visibility: z.enum(["public", "unlisted", "organization_only"]),
      }),
    )
    .max(20),
});

export const history = z.object({
  campaigns: z
    .array(
      eligible.extend({
        campaignId: z.uuid(),
        projectId: z.uuid().nullable(),
        subject: z.string().min(1),
        createdAt: z.iso.datetime({ offset: true }),
        status: z.enum(["draft", "queued"]),
        queuedCount: count,
        acceptedCount: count,
        deliveredCount: count,
        suppressedCount: count,
        failedCount: count,
        unknownCount: count,
      }),
    )
    .max(30),
});
