import { expect, test } from "bun:test";
import { loadHoursRoster } from "./load-hours-roster";

test("a concurrent conversion appears exactly once as a signup", async () => {
  let converted = false;
  const result = await loadHoursRoster({
    readPaperEntries: async () => (converted ? [] : [{ id: "paper" }]),
    readSignups: async () => {
      converted = true;
      return [{ id: "signup" }];
    },
    readPaperIds: async () => [],
  });
  expect(result).toEqual({ signups: [{ id: "signup" }], paperEntries: [] });
});

test("an unstable paper roster asks the organizer to refresh", async () => {
  await expect(
    loadHoursRoster({
      readPaperEntries: async () => [{ id: "first" }],
      readSignups: async () => [],
      readPaperIds: async () => [{ id: "replacement" }],
    }),
  ).rejects.toThrow("changed while loading");
});
