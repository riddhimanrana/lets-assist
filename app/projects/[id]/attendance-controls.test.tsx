import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { CreatorDashboardNotices } from "./CreatorDashboardNotices";
import { ScheduleSlotStep } from "./paper-signups/ScheduleSlotStep";
import type { Project } from "@/types";

test("session selection waits for its click handler on first render", () => {
  const html = renderToStaticMarkup(
    <ScheduleSlotStep
      slotOptions={[
        {
          id: "oneTime",
          label: "Main session",
          windowStartsAt: 0,
          windowEndsAt: 3600000,
        },
      ]}
      selectedSlotId="oneTime"
      timezone="UTC"
      onSelect={() => {}}
      onContinue={() => {}}
    />,
  );
  expect(html.match(/<[^>]+role="radio"[^>]*>/u)?.[0]).toContain(
    'aria-disabled="true"',
  );
  expect(html.match(/<button\b[^>]*>/u)?.[0]).toContain('disabled=""');
});

test("the organizer QR preview waits for its click handler on first render", () => {
  const html = renderToStaticMarkup(
    <CreatorDashboardNotices
      project={{ id: "fictional", verification_method: "qr-code" } as Project}
      phase={{
        isCancelled: false,
        isStartingSoon: false,
        isInProgress: false,
        isCompleted: false,
        isCheckInOpen: false,
        hasQrPreview: true,
      }}
      hasActiveUnpublishedSessions={false}
      unpublishedSummary={null}
      onOpenQrCodes={() => {}}
    />,
  );
  expect(html).toContain("Preview QR codes");
  expect(html.match(/<button\b[^>]*>/u)?.[0]).toContain('disabled=""');
});
