import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { articles, sections, type HelpSection } from "./articles";
import { resolveHelpTarget, schoolTopics, searchHelp } from "./search";

describe("help navigation", () => {
  test("every guide and chapter result has a unique stable destination", () => {
    const known = new Set(Object.keys(sections));
    for (const item of [...articles, ...schoolTopics]) {
      expect(known.has(item.id)).toBe(false);
      known.add(item.id);
      const section = "section" in item ? item.section : "schools";
      expect(resolveHelpTarget(item.id)).toEqual({ topic: item.id, section });
      expect(searchHelp(item.title)[0].id).toBe(item.id);
      if ("action" in item) {
        const path = item.action[1].split(/[?#]/u)[0];
        expect(
          existsSync(new URL(".." + path + "/page.tsx", import.meta.url)),
        ).toBe(true);
      }
    }
  });
  test("matches mixed case, punctuation and terms from instructions, with title matches first", () => {
    expect(searchHelp("  CHAPTER  setup  ")[0].id).toBe("schools-setup");
    expect(searchHelp("member export data")[0].id).toBe(
      "data-export-organization",
    );
    expect(searchHelp("self–reported")[0].id).toBe(
      "certificates-understanding",
    );
    expect(searchHelp("late checkout")[0].id).toBe("projects-live-attendance");
    expect(searchHelp("góogle calendar")[0].id).toBe("projects-calendar");
    expect(searchHelp("6-digit")[0].id).toBe("organizations-volunteers");
    expect(searchHelp("invitation wrong account")[0].id).toBe(
      "organizations-volunteers",
    );
    expect(searchHelp("switch account")[0].id).toBe("organizations-volunteers");
    expect(
      searchHelp("signup only").some((item) => item.id === "projects-creating"),
    ).toBe(true);
    expect(searchHelp("...")).toEqual([]);
    expect(searchHelp("asdfqz")).toEqual([]);
  });
  test("separates personal visibility, feed preferences and event subscriptions", () => {
    expect(searchHelp("private directory")[0].id).toBe("account-profile");
    expect(searchHelp("unsubscribe invitations")[0].id).toBe(
      "account-notifications",
    );
    expect(searchHelp("hide home feed")[0].id).toBe("account-content");
  });
  test("accepts section shortcuts and falls back safely on other fragments", () => {
    for (const section of Object.keys(sections) as HelpSection[])
      expect(resolveHelpTarget(section)).toEqual({ section });
    for (const unknown of [
      "",
      "missing",
      "__proto__",
      "toString",
      "%%",
      "plugins?token=fixture",
    ]) {
      expect(resolveHelpTarget(unknown)).toEqual({
        section: "getting-started",
      });
    }
  });
});
