import { expect, test } from "@playwright/test";

test("public deep health reads all seven tables without returning counts or credentials", async ({
  request,
}) => {
  const response = await request.get("/api/status?deep=1");
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  const { checks } = await response.json();
  const check = (name: string) =>
    checks.find((item: { name: string }) => item.name === name);
  expect(check("database").state).toBe("pass");
  expect(check("database").details.projectsCountApprox).toBeNull();
  expect(check("tables-deep").state).toBe("pass");
  const tables = Object.values(check("tables-deep").details.tableStates);
  expect(tables).toHaveLength(7);
  expect(
    tables.every((entry) => Object.keys(entry as object).join("") === "state"),
  ).toBe(true);
  const head = await request.head("/api/status");
  expect(head.status()).toBe(200);
  expect((await head.body()).length).toBe(0);
});
