import "server-only";
import type { getAdminClient } from "@/lib/supabase/admin";
import { normalizeReportStatus } from "../report-status";

type ReportRevision = {
  id: string;
  status: string | null;
  updated_at: string | null;
  reviewed_by: string | null;
};

// A model response can arrive minutes after a human decision. Scope writes to
// the exact unreviewed revision that was classified and confirm it still exists.
export async function saveReportTriage(
  supabase: ReturnType<typeof getAdminClient>,
  report: ReportRevision,
  patch: {
    status: string;
    priority: string;
    updated_at: string;
    ai_metadata: object;
    resolution_notes?: string;
  },
) {
  if (
    report.reviewed_by ||
    !["pending", "under_review"].includes(
      normalizeReportStatus(report.status),
    ) ||
    !["pending", "under_review"].includes(patch.status)
  )
    return "stale";
  let query = supabase
    .from("content_reports")
    .update(patch)
    .eq("id", report.id)
    .is("reviewed_by", null);
  query =
    report.status === null
      ? query.is("status", null)
      : query.eq("status", report.status);
  query =
    report.updated_at === null
      ? query.is("updated_at", null)
      : query.eq("updated_at", report.updated_at);
  const { data, error } = await query.select("id").maybeSingle();
  if (error) return "failed";
  return data?.id === report.id ? "saved" : "stale";
}
