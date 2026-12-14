import type { AdminQueueSnapshot } from "./server/queue-snapshot";

export function emptyQueueSnapshot(): AdminQueueSnapshot {
  return {
    feedbackCount: 0,
    trustedPendingCount: 0,
    flaggedContent: [],
    reportPreview: [],
    reports: {
      total: 0,
      pending: 0,
      underReview: 0,
      escalated: 0,
      resolved: 0,
      highPriority: 0,
      openHighPriority: 0,
      recentWeek: 0,
    },
    moderation: {
      total: 0,
      pending: 0,
      pendingReports: 0,
      pendingFlags: 0,
      resolved: 0,
      blocked: 0,
      critical: 0,
      recentWeek: 0,
      aiApproved: 0,
      automationTotal: 0,
      automationLast24h: 0,
      lastAutomationAt: null,
    },
  };
}
