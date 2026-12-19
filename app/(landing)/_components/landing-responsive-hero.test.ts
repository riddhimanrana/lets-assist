import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { HeroContent } from "./HeroContent";
import { buildDemoProject } from "./demo-project";

describe("landing preview", () => {
  const html = renderToStaticMarkup(
    createElement(HeroContent, { demoDateAnchor: "2026-12-19" }),
  );

  test("offers both paths and an interactive example before hydration", () => {
    expect(html).toContain('href="/projects"');
    expect(html).toContain('href="#org-tooling"');
    expect(html).toContain("Interactive demo");
    expect(html).toContain("Santa Cruz Beach Cleanup");
    expect(html).toContain("Jan 19 - Jan 20, 2027");
    expect(html).toContain("Explore full project");
    expect(html).not.toContain('href="/projects/demo-');
    expect(html).not.toContain("<form");
  });

  test("the two sample shifts come from the full demo and have no live signup URL", () => {
    const { project, days, remainingSlots } = buildDemoProject("2026-12-19");
    expect(project.id).toStartWith("demo-");
    expect(days).toHaveLength(2);
    expect(Object.keys(remainingSlots)).toHaveLength(4);
    for (const [index, day] of days.entries()) {
      const first = day.slots[0];
      expect(html).toContain(`aria-label="Try signup for ${first.name}"`);
      expect(remainingSlots[`${day.date}-${index}-0`]).toBeGreaterThan(0);
    }
  });
});
