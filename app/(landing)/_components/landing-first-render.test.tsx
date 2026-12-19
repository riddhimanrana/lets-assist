import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { LandingLazySections } from "../LandingLazySections";
import ComparisonSection from "./ComparisonSection";
import { RealCheckIn } from "./RealCheckIn";
import VolunteerJourneySection from "./VolunteerJourneySection";

// The real components render here, with the real motion library, so an
// entrance that starts hidden shows up as the inline style a browser would
// receive before any script runs.
function hiddenFirstRenderStyles(markup: string) {
  return [...markup.matchAll(/style="([^"]*)"/gu)]
    .map((match) => match[1])
    .filter(
      (style) =>
        /(?:^|;)opacity:\s*0(?:;|$)/u.test(style) ||
        /scale(?:X|Y)?\(0(?:,\s*0)?\)/u.test(style) ||
        /(?:^|;)(?:display:\s*none|visibility:\s*hidden)(?:;|$)/u.test(style),
    );
}

function readableText(markup: string) {
  return markup
    .replace(/<[^>]+>/gu, " ")
    .replace(/&#x27;/gu, "'")
    .replace(/&amp;/gu, "&")
    .replace(/\s+/gu, " ");
}

function linkDestination(markup: string, name: string) {
  for (const [, attributes, content] of markup.matchAll(
    /<a\s([^>]*)>([\s\S]*?)<\/a>/gu,
  )) {
    if (readableText(content).trim() === name) {
      return /href="([^"]*)"/u.exec(attributes)?.[1];
    }
  }
  return undefined;
}

describe("landing first-response visibility", () => {
  test("the final signup and demo actions are visible in the first response", () => {
    const html = renderToStaticMarkup(
      createElement(LandingLazySections, { demoDateAnchor: "2026-10-31" }),
    );
    expect(linkDestination(html, "Create a volunteer account")).toBe("/signup");
    expect(readableText(html)).toContain("Who will you help today?");
    expect(readableText(html)).toContain("Play demo video");
    expect(hiddenFirstRenderStyles(html)).toEqual([]);
    expect(html).not.toContain("<iframe");
  });

  test("comparison copy, table and first mock panel start visible without JavaScript", () => {
    const html = renderToStaticMarkup(createElement(ComparisonSection));
    const text = readableText(html);
    for (const copy of [
      "Compare volunteer tools",
      "See how each product handles",
      "90 minutes they served",
      "Check in at 9:00 AM",
      "Check out at 10:30 AM",
      "Get a certificate for 90 minutes once approved",
      "QR check-in and check-out",
      "Explore opportunities",
      "Volunteer Signup Sheet",
    ]) {
      expect(text).toContain(copy);
    }
    expect(hiddenFirstRenderStyles(html)).toEqual([]);
  });

  test("reference comparison and testimonials render before the final CTA", () => {
    const html = renderToStaticMarkup(
      createElement(LandingLazySections, { demoDateAnchor: "2026-10-31" }),
    );
    const text = readableText(html);
    expect(text).not.toContain("A workspace shaped around a school chapter");
    expect(html).not.toContain("csf-point-review-preview.png");
    expect(text).toContain("Compare volunteer tools");
    expect(text).toContain("What our community is saying");
    expect(text).toContain("Who will you help today?");
    const comparison = html.indexOf('id="comparison"');
    const testimonials = html.indexOf('id="testimonials"');
    const cta = html.indexOf('id="cta"');
    expect(comparison).toBeGreaterThan(-1);
    expect(testimonials).toBeGreaterThan(comparison);
    expect(cta).toBeGreaterThan(testimonials);
    expect(html).toContain(
      'aria-label="Feedback from teachers, advisors and community groups"',
    );
    expect(html).toContain('tabindex="0"');
    expect(hiddenFirstRenderStyles(html)).toEqual([]);
  });

  test("the three attendance methods start visible without JavaScript", () => {
    // Rendered directly: outside a Next request next/dynamic would render
    // only the empty loading slot for this section.
    const section = renderToStaticMarkup(createElement(RealCheckIn));
    expect(section).toStartWith('<section id="check-in"');
    const text = readableText(section);
    for (const copy of [
      "Ways to take attendance",
      "Check volunteers in and out from your roster",
      "Use signup only when you just need a headcount",
      "QR code check-in",
      "Automatic check-in",
      "Paper sheet scanning",
      "Waivers at signup",
    ]) {
      expect(text).toContain(copy);
    }
    expect(hiddenFirstRenderStyles(section)).toEqual([]);
  });

  test("journey heading, certificate preview and all step cards start visible without JavaScript", () => {
    const html = renderToStaticMarkup(createElement(VolunteerJourneySection));
    const text = readableText(html);
    for (const copy of [
      "From sign-up to certificate",
      "Browse feed",
      "Sign up & confirm",
      "QR check-in/out",
      "Track progress",
      "Get a certificate",
      "Certificate of Volunteer Service",
      "Example Volunteer",
    ]) {
      expect(text).toContain(copy);
    }
    expect(hiddenFirstRenderStyles(html)).toEqual([]);
  });

  test("the organization section is readable around a compact demo fallback", () => {
    // Outside a Next request next/dynamic renders each `loading` fallback, so
    // this is the markup a browser holds while the client-only demo is absent.
    // The two tests above render the server-rendered sections directly.
    const html = renderToStaticMarkup(
      createElement(LandingLazySections, { demoDateAnchor: "2026-10-31" }),
    );
    const section = /<section id="org-tooling"[\s\S]*?<\/section>/u.exec(
      html,
    )?.[0];
    expect(section).toBeDefined();
    const text = readableText(section ?? "");
    for (const copy of [
      "Your organization dashboard",
      "Plan your projects",
      "Reach volunteers",
      "Report on service",
      "Manage your organization",
      "Interactive organization demo",
    ]) {
      expect(text).toContain(copy);
    }
    expect(section).toMatch(/<h2[\s>]/u);
    expect(linkDestination(section ?? "", "Start a project")).toBe(
      "/projects/create",
    );
    expect(linkDestination(section ?? "", "Set up an organization")).toBe(
      "/organization/create",
    );
    expect(linkDestination(section ?? "", "Ask about setup")).toBe("/contact");
    expect(hiddenFirstRenderStyles(section ?? "")).toEqual([]);
  });
});
