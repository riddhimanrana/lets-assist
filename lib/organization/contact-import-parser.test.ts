import { describe, expect, test } from "bun:test";
import * as XLSX from "xlsx";
import { parseContactImportFile } from "./contact-import-parser";
import { isValidEmail, parseEmails } from "@/utils/email-parser";

function csv(contents: string) {
  return new File([contents], "fictional.csv", { type: "text/csv" });
}

describe("invitation file review", () => {
  test("keeps the first address in headerless files even if a value contains mail, name or role", async () => {
    const result = await parseContactImportFile(
      csv("firstname@mail.example,Role Example\nfirst@local.test,Second"),
    );
    expect(result.rows.map((row) => row.email)).toEqual([
      "firstname@mail.example",
      "first@local.test",
    ]);
    expect(result.rows[0].rowNumber).toBe(1);
  });

  test("combines first and last names without mistaking username for a person's name", async () => {
    const result = await parseContactImportFile(
      csv(
        "username,First Name,Last Name,Email Address,Phone\nexample,Ana,Ruiz,ANA@local.test,001234",
      ),
    );
    expect(result.rows[0]).toMatchObject({
      email: "ana@local.test",
      fullName: "Ana Ruiz",
      profileData: {
        username: "example",
        first_name: "Ana",
        last_name: "Ruiz",
        phone: "001234",
        full_name: "Ana Ruiz",
      },
    });
  });

  test("preserves UTF-8 names, quotes and literal leading zeroes in CSV", async () => {
    const file = csv(
      '\uFEFFEmail,Full Name,Phone\nfirst@local.test,"Ána, 蔡",001202',
    );
    const { rows } = await parseContactImportFile(file);
    expect(rows[0]).toMatchObject({
      fullName: "Ána, 蔡",
      profileData: { phone: "001202" },
    });
  });

  test("does not interpret a mailing address or an email preference as the contact column", async () => {
    const input = csv(
      "Mailing address,Email preference,Email,Full name\nOne Test Lane,Weekly,one@local.test,One Example",
    );
    expect((await parseContactImportFile(input)).rows[0]?.email).toBe(
      "one@local.test",
    );
  });

  test("keeps sheet row numbers, first sheet only, and distinct duplicate and malformed totals", async () => {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      book,
      XLSX.utils.aoa_to_sheet([
        ["Name", "E-mail"],
        ["Example", "Valid@local.test"],
        [],
        ["Broken", "x"],
        ["Repeated", "VALID@local.test"],
        ["Missing", ""],
      ]),
      "Invites",
    );
    XLSX.utils.book_append_sheet(
      book,
      XLSX.utils.aoa_to_sheet([["extra@local.test"]]),
      "Other",
    );
    const file = new File(
      [XLSX.write(book, { type: "buffer", bookType: "xlsx" })],
      "contacts.xlsx",
    );
    const parsed = await parseContactImportFile(file);
    expect(parsed.rows.map((row) => row.email)).toEqual(["valid@local.test"]);
    expect(parsed.invalidRows.map((r) => r.rowNumber)).toEqual([4, 5, 6]);
    expect(parsed.summary).toEqual({
      totalRows: 5,
      validRows: 1,
      invalidRows: 3,
      duplicateRows: 1,
      skippedEmptyRows: 1,
    });
  });

  test("refuses ambiguous recipient columns and rows beyond the supported count", async () => {
    await expect(
      parseContactImportFile(
        csv("Email,Email Address\na@local.test,b@local.test"),
      ),
    ).rejects.toThrow(/one email/i);
    await expect(
      parseContactImportFile(csv("a@local.test\n".repeat(25001))),
    ).rejects.toThrow(/many rows/i);
  });

  test("accepts a single mailbox per row, preserves pasted display names and deduplicates", () => {
    for (const invalid of [
      "Jordan<one@example.test>",
      "x@example.test,second",
      "x@example.test;another",
      "two..dots@local.test",
      "a@.local.test",
    ]) {
      expect(isValidEmail(invalid)).toBe(false);
    }
    expect(
      parseEmails(
        "Example <one+test@local.test>\nONE+TEST@local.test,second@local.test",
      ),
    ).toEqual(["one+test@local.test", "second@local.test"]);
  });
});
