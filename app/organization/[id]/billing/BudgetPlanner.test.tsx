import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { BillingEstimate } from "@/lib/payments/organization/store";
import { BudgetPlanner, projectMonthlyBudget } from "./BudgetPlanner";

const quote: BillingEstimate["quote"] = {
  period: "2026-12-01",
  activeMembers: 73,
  includedMembers: 70,
  unitCents: 35,
  membershipCents: 105,
  pluginCents: 825,
  subtotalCents: 930,
  customRequired: false,
  plugins: [
    {
      key: "club",
      name: "Club",
      installed: true,
      sponsored: false,
      cents: 825,
    },
    {
      key: "optional",
      name: "Optional",
      installed: false,
      sponsored: false,
      cents: 500,
    },
    {
      key: "required",
      name: "Required",
      installed: true,
      sponsored: true,
      cents: 0,
    },
  ],
};

test("membership changes use the quoted allowance, unit rate and enabled plugin subtotal", () => {
  const original = structuredClone(quote);
  for (const input of ["0", "69", "70"]) {
    expect(projectMonthlyBudget(quote, input)).toEqual({
      additional: 0,
      subtotalCents: 825,
      comparison: "$1.05 less than the current estimate",
    });
  }
  expect(projectMonthlyBudget(quote, "71").subtotalCents).toBe(860);
  expect(projectMonthlyBudget(quote, " 75 ")).toEqual({
    additional: 5,
    subtotalCents: 1000,
    comparison: "$0.70 more than the current estimate",
  });
  expect(quote).toEqual(original);
});

test("invalid or unsafe amounts never show a stale projection", () => {
  for (const input of ["", " ", "-1", "2.7", "10e3", "9 people", "1000001"]) {
    const result = projectMonthlyBudget(quote, input);
    expect(result.error).toContain("whole number");
    expect(result.subtotalCents).toBeUndefined();
  }
  expect(projectMonthlyBudget(quote, "1000000").error).toBeUndefined();
  expect(
    projectMonthlyBudget({ ...quote, unitCents: Number.MAX_SAFE_INTEGER }, "72")
      .error,
  ).toContain("too large");
});

test("the initial and reset value is the current quote and cannot submit a payment", () => {
  const html = renderToStaticMarkup(<BudgetPlanner quote={quote} />);
  expect(html).toContain("Expected active members");
  expect(html).toContain('value="73"');
  expect(html).toContain("70 included");
  expect(html).toContain("$0.35 per additional member");
  expect(html).toContain("$9.30");
  expect(html).toContain("Same as the current estimate");
  expect(html).toContain('role="status"');
  expect(html).toContain('type="button"');
  expect(html).toContain("Reset");
  expect(html).not.toContain("<form");
  expect(html).not.toContain('type="submit"');
  expect(html).not.toContain("Partial monthly estimate");
});

test("an enabled plugin without a rate marks both estimates as partial", () => {
  const partial = {
    ...quote,
    customRequired: true,
    plugins: [
      ...quote.plugins,
      {
        key: "custom",
        name: "Custom",
        installed: true,
        sponsored: false,
        cents: null,
      },
    ],
  };
  const html = renderToStaticMarkup(<BudgetPlanner quote={partial} />);
  expect(html).toContain("Partial monthly estimate");
  expect(html).toContain("$9.30");
  expect(html).toContain("exclude enabled plugins that need a custom quote");
  expect(projectMonthlyBudget(partial, "75").subtotalCents).toBe(1000);
});
