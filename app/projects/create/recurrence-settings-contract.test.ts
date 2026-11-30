import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  RECURRENCE_INTERVAL_MAX,
  RECURRENCE_OCCURRENCE_MAX,
} from "@/lib/projects/schedule-validation";
import RecurrenceSettings from "./RecurrenceSettings";

test("recurrence controls accept the same bounds as the saved schedule", () => {
  const markup = renderToStaticMarkup(
    createElement(RecurrenceSettings, {
      recurrence: {
        enabled: true,
        frequency: "daily",
        interval: RECURRENCE_INTERVAL_MAX,
        endType: "after_occurrences",
        endOccurrences: 1,
        weekdays: [],
      },
      updateRecurrence: () => {},
      eventType: "oneTime",
    }),
  );
  const inputs = markup.match(/<input\b[^>]*>/gu) ?? [];
  for (const [id, max] of [
    ["recurrence-interval", RECURRENCE_INTERVAL_MAX],
    ["recurrence-end-occurrences", RECURRENCE_OCCURRENCE_MAX],
  ] as const) {
    const input = inputs.find((tag) => tag.includes(`id="${id}"`));
    expect(input).toContain('min="1"');
    expect(input).toContain(`max="${max}"`);
  }
});
