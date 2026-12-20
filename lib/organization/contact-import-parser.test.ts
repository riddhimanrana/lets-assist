import { expect, test } from "bun:test";
import * as XLSX from "xlsx";
import { parseContactImportFile } from "./contact-import-parser";

const csv = (lines: string) =>
  parseContactImportFile(new File([lines], "roster.csv", { type: "text/csv" }));

test("spreadsheet corrections refer to the original row even after a gap", async () => {
  const sheet = XLSX.utils.aoa_to_sheet([
    ["email"],
    ["first@example.org"],
    [],
    ["invalid"],
  ]);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "Students");
  const result = await parseContactImportFile(
    new File(
      [XLSX.write(workbook, { type: "array", bookType: "xlsx" })],
      "student-list.xlsx",
    ),
  );
  expect(result.invalidRows[0].rowNumber).toBe(4);
  expect(result.rows[0].rowNumber).toBe(2);
});

test("a headerless first address containing mail, name or role is still a recipient", async () => {
  for (const first of [
    "student@gmail.example",
    "name@example.test",
    "role@example.test",
  ]) {
    const parsed = await csv(first + ",Student\npeer@example.test,Peer");
    expect(parsed.summary.validRows).toBe(2);
    expect(parsed.rows[0]).toMatchObject({
      email: first,
      fullName: "Student",
      rowNumber: 1,
    });
  }
});

test("xlsx prefers an explicit email over other address columns", async () => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet([
      ["Mailing Address", "Parent Email", "Email Address", "Name"],
      ["Sample", "parent@example.test", "Student+tag@example.test", "Example"],
    ]),
    "Roster",
  );
  const file = new File(
    [XLSX.write(book, { type: "buffer", bookType: "xlsx" })],
    "roster.xlsx",
  );
  const result = await parseContactImportFile(file);
  expect(result.rows.map((row) => row.email)).toEqual([
    "student+tag@example.test",
  ]);
});

test("ambiguous headers require a deliberate choice before inviting anyone", async () => {
  await expect(
    csv("Parent email,Student email\nparent@example.test,student@example.test"),
  ).rejects.toThrow("Multiple email columns");
  await expect(
    csv("email,email\na@example.test,b@example.test"),
  ).rejects.toThrow("Multiple email columns");
});

test("file validation matches the addresses the sender will accept", async () => {
  for (const header of ["email", "mail", "Student Email"]) {
    const parsed = await csv(
      header +
        "\nstudent@example.test\nStudent@example.test\nfoo..bar@example.test",
    );
    expect(parsed.summary).toMatchObject({
      validRows: 1,
      invalidRows: 2,
      duplicateRows: 1,
    });
    expect(parsed.invalidRows[1].rowNumber).toBe(4);
  }
});
