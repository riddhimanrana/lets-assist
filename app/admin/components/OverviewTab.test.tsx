import { describe, expect, test } from "bun:test";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { emptyQueueSnapshot } from "../queue-snapshot.test-fixture";
import { OverviewTab } from "./OverviewTab";

type Props = ComponentProps<typeof OverviewTab>;

function overview({
  afterHeader,
  ...overrides
}: Partial<Props["snapshot"]> & Pick<Props, "afterHeader"> = {}) {
  return renderToStaticMarkup(
    <OverviewTab
      afterHeader={afterHeader}
      snapshot={{ ...emptyQueueSnapshot(), ...overrides }}
    />,
  );
}

describe("admin overview queue signals", () => {
  test("zero counts cannot promise a successful empty read", () => {
    const html = overview();
    expect(html).not.toContain("All clear");
    expect(html).toContain("Pending review");
    expect(html).toContain("AI &amp; system flags");
    expect(html).toContain("User submitted reports");
  });

  test("a report still under review is visible even when pending is zero", () => {
    const html = overview({
      reportPreview: [
        {
          id: "fictional-review-report",
          reason: "Fictional report awaiting review",
          status: "under_review",
          priority: "high",
          created_at: null,
        },
      ],
    });
    expect(html).toContain("Fictional report awaiting review");
    expect(html).not.toContain("No open reports");
    expect(html).toContain('href="/admin/moderation?queue=under_review"');
    expect(html).not.toContain("All clear");
  });

  test("historical high-priority totals alone do not create a new destructive alert", () => {
    const html = overview({
      reports: {
        ...emptyQueueSnapshot().reports,
        total: 2,
        pending: 0,
        resolved: 2,
        highPriority: 2,
        recentWeek: 0,
      },
    });
    expect(html).toContain("High priority");
    expect(html).not.toContain('data-variant="destructive"');
  });

  test("positive queues use specific pending guidance rather than an all-clear claim", () => {
    const html = overview({
      trustedPendingCount: 1,
      reports: { ...emptyQueueSnapshot().reports, pending: 2 },
      moderation: {
        ...emptyQueueSnapshot().moderation,
        pendingFlags: 3,
        pendingReports: 2,
        pending: 5,
      },
    });
    expect(html).toContain("Pending moderation items");
    expect(html).toContain("Pending review");
    expect((html.match(/data-variant="warning"/gu) ?? []).length).toBe(3);
    expect(html).not.toContain("All clear");
  });
});

test("links go to the matching queue and never classify lifetime feedback as pending", () => {
  const html = overview({
    feedbackCount: 1234,
    reportPreview: [
      {
        id: "synthetic",
        status: "escalated",
        priority: "critical",
        reason: "<script>unsafe</script>",
        created_at: null,
      },
    ],
  });
  expect(html).toContain("1,234");
  expect(html).toContain("All submissions");
  expect(html).toContain('href="/admin/moderation?queue=flagged"');
  expect(html).toContain('href="/admin/moderation?queue=escalated"');
  expect(html).not.toContain("<script>unsafe");
  expect(html).not.toContain("Closed this cycle");
  expect(html).not.toContain("week over week");
});

describe("admin overview composition", () => {
  test("a page-level control sits under the one heading and above the stats", () => {
    const html = overview({
      afterHeader: <section>Fictional page control</section>,
    });
    expect(html.match(/<h1\b/gu)).toHaveLength(1);
    const heading = html.indexOf("<h1");
    const headerAction = html.indexOf("Review moderation queue");
    const control = html.indexOf("Fictional page control");
    const stats = html.indexOf("Trusted applications");
    expect(heading).toBeGreaterThan(-1);
    expect(headerAction).toBeGreaterThan(heading);
    expect(control).toBeGreaterThan(headerAction);
    expect(stats).toBeGreaterThan(control);
  });

  test("the overview renders unchanged when no control is passed", () => {
    const html = overview();
    expect(html.match(/<h1\b/gu)).toHaveLength(1);
    expect(html).not.toContain("Fictional page control");
  });
});
