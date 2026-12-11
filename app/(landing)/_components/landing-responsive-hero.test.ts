import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

function readComponent(fileName: string) {
  return readFileSync(new URL(`./${fileName}`, import.meta.url), "utf8");
}

const heroSource = readComponent("HeroContent.tsx");
const scribbleSource = readComponent("Scribble.tsx");

describe("landing hero", () => {
  test("uses phone-specific heading and supporting-copy rhythm", () => {
    expect(heroSource).toContain("text-[2.25rem]");
    expect(heroSource).toContain("sm:leading-[0.98]");
    expect(heroSource).toContain("text-sm leading-6");
    expect(heroSource).toContain("sm:leading-8");
    expect(heroSource).toContain("pt-6 sm:px-6 sm:pt-10");
    expect(heroSource).toContain('className="mt-7 sm:mt-10"');
  });

  test("the volunteer and organizer choices stack on phones and sit side by side on wider screens", () => {
    const actions =
      /<motion\.div[^>]+className="([^"]+)"[^>]*>\s*<MotionLinkButton href="\/projects">/u.exec(
        heroSource,
      );
    expect(actions?.[1]).toContain("flex-col");
    expect(actions?.[1]).toContain("sm:flex-row");
  });

  test("the volunteer project link uses the primary button and the dashboard link uses its outline style", () => {
    expect(heroSource).toContain('<MotionLinkButton href="/projects">');
    expect(heroSource).toContain(
      '<MotionLinkButton href="#org-tooling" tone="outline">',
    );
    expect(heroSource).not.toContain("bg-black text-white");
  });

  test("sets handwritten notes in the handwriting font", () => {
    expect(scribbleSource).toContain("font-cheese-milky");
    expect(heroSource).toMatch(
      /className="font-cheese-milky[^"]*">\s*try our interactive demo/,
    );
  });
});
