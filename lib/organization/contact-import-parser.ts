import "server-only";

import * as XLSX from "xlsx";
import { isValidEmail } from "@/utils/email-parser";
import type {
  ContactImportFileType,
  ContactImportInvalidRow,
  ContactImportParseSummary,
  ContactImportParsedRow,
} from "@/types/contact-import";

export class ContactImportFileError extends Error {}

const MAX_IMPORT_ROWS = 25_000;
const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024;

const EMAIL_HEADER_KEYS = [
  "email",
  "emailaddress",
  "emailid",
  "contactemail",
  "primaryemail",
  "emailaddress1",
  "email1value",
  "mail",
];

const NAME_HEADER_KEYS = ["name", "fullname", "displayname", "contactname"];

const PROFILE_FIELD_KEY_ALIASES: Record<string, string> = {
  name: "full_name",
  fullname: "full_name",
  full_name: "full_name",
  firstname: "first_name",
  first_name: "first_name",
  lastname: "last_name",
  last_name: "last_name",
  phone: "phone",
  phonenumber: "phone",
  phone_number: "phone",
  mobile: "phone",
  mobilenumber: "phone",
  mobile_number: "phone",
  cell: "phone",
  cellphone: "phone",
  cell_phone: "phone",
  avatar: "avatar_url",
  avatarurl: "avatar_url",
  avatar_url: "avatar_url",
  username: "username",
  company: "company",
  organization: "organization",
  notes: "notes",
  note: "notes",
};

export interface ParsedContactImportResult {
  fileType: ContactImportFileType;
  rows: ContactImportParsedRow[];
  invalidRows: ContactImportInvalidRow[];
  summary: ContactImportParseSummary;
}

function normalizeHeader(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function normalizeMetadataHeader(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_");
}

function normalizeProfileFieldKey(header: string): string | null {
  const normalized = normalizeMetadataHeader(header);
  if (!normalized) {
    return null;
  }

  return Object.hasOwn(PROFILE_FIELD_KEY_ALIASES, normalized)
    ? PROFILE_FIELD_KEY_ALIASES[normalized]
    : normalized;
}

function inferFileType(fileName: string): ContactImportFileType | null {
  const lowerFileName = fileName.toLowerCase();

  if (lowerFileName.endsWith(".csv")) {
    return "csv";
  }

  if (lowerFileName.endsWith(".xlsx")) {
    return "xlsx";
  }

  if (lowerFileName.endsWith(".xls")) {
    return "xls";
  }

  return null;
}

function getIndexedRows(
  rawRows: unknown[],
  firstRow: number,
): Array<{ sourceRowNumber: number; cells: string[] }> {
  const indexedRows: Array<{ sourceRowNumber: number; cells: string[] }> = [];

  for (let i = 0; i < rawRows.length; i++) {
    const rawRow = rawRows[i];

    if (!Array.isArray(rawRow)) {
      continue;
    }

    const cells = rawRow.map((cell) => String(cell ?? "").trim());
    const hasAnyValue = cells.some((cell) => cell.length > 0);

    if (!hasAnyValue) {
      continue;
    }

    indexedRows.push({
      sourceRowNumber: firstRow + i,
      cells,
    });
  }

  return indexedRows;
}

export async function parseContactImportFile(
  file: File,
): Promise<ParsedContactImportResult> {
  if (!file || !file.name) {
    throw new ContactImportFileError("Please choose a file to import.");
  }

  if (file.size === 0) {
    throw new ContactImportFileError("The uploaded file is empty.");
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    throw new ContactImportFileError(
      "File is too large. Maximum supported size is 15MB.",
    );
  }

  const fileType = inferFileType(file.name);
  if (!fileType) {
    throw new ContactImportFileError(
      "Unsupported file type. Please upload a CSV or Excel (.xlsx/.xls) file.",
    );
  }

  const fileBuffer = Buffer.from(await file.arrayBuffer());
  const workbook = XLSX.read(
    fileType === "csv" ? fileBuffer.toString("utf8") : fileBuffer,
    {
      type: fileType === "csv" ? "string" : "buffer",
      raw: true,
      sheets: 0,
      sheetRows: MAX_IMPORT_ROWS + 2,
      dense: true,
      cellDates: false,
    },
  );

  if (!workbook.SheetNames.length) {
    throw new ContactImportFileError(
      "No worksheet found in the uploaded file.",
    );
  }

  const firstSheetName = workbook.SheetNames[0];
  const worksheet = workbook.Sheets[firstSheetName];

  if (!worksheet) {
    throw new ContactImportFileError(
      "Unable to read the first worksheet from the uploaded file.",
    );
  }

  const range = XLSX.utils.decode_range(
    worksheet["!fullref"] ?? worksheet["!ref"] ?? "A1",
  );
  if (range.e.r >= MAX_IMPORT_ROWS + 1) {
    throw new ContactImportFileError(
      `Too many rows. Maximum supported rows per import: ${MAX_IMPORT_ROWS}.`,
    );
  }
  if (range.e.c >= 256) {
    throw new ContactImportFileError(
      "Choose a contact sheet with up to 256 columns.",
    );
  }
  const rawRows = XLSX.utils.sheet_to_json(worksheet, {
    header: 1,
    raw: false,
    defval: "",
    blankrows: true,
  }) as unknown[];

  const indexedRows = getIndexedRows(rawRows, range.s.r + 1);

  if (indexedRows.length === 0) {
    return {
      fileType,
      rows: [],
      invalidRows: [],
      summary: {
        totalRows: 0,
        validRows: 0,
        invalidRows: 0,
        duplicateRows: 0,
        skippedEmptyRows: 0,
      },
    };
  }

  const firstDataCandidate = indexedRows[0];
  const normalizedFirstRow = firstDataCandidate.cells.map(normalizeHeader);
  // An email address (including one at a domain containing "mail") is data.
  // Match whole headers so "username" and "mailing address" never win.
  const emailColumns = normalizedFirstRow.flatMap((header, index) =>
    EMAIL_HEADER_KEYS.includes(header) ? [index] : [],
  );
  const emailHeaderIndex = emailColumns[0] ?? -1;
  const nameHeaderIndex = normalizedFirstRow.findIndex((header) =>
    NAME_HEADER_KEYS.includes(header),
  );
  const hasHeaderRow =
    !firstDataCandidate.cells.some((cell) => cell.includes("@")) &&
    (emailHeaderIndex >= 0 ||
      nameHeaderIndex >= 0 ||
      normalizedFirstRow.some((header) =>
        ["firstname", "lastname", "role", "username"].includes(header),
      ));

  if (hasHeaderRow && emailColumns.length > 1) {
    throw new ContactImportFileError(
      "Keep just one email column so we know which addresses to invite.",
    );
  }
  if (hasHeaderRow && emailHeaderIndex < 0) {
    throw new ContactImportFileError(
      "Could not find an email column. Add a header like 'email' or 'email address'.",
    );
  }

  const emailColumnIndex = hasHeaderRow ? emailHeaderIndex : 0;
  const fullNameColumnIndex = hasHeaderRow
    ? nameHeaderIndex
    : firstDataCandidate.cells.length > 1
      ? 1
      : -1;

  const rowStartIndex = hasHeaderRow ? 1 : 0;
  if (indexedRows.length - rowStartIndex > MAX_IMPORT_ROWS) {
    throw new ContactImportFileError(
      `Too many rows. Maximum supported rows per import: ${MAX_IMPORT_ROWS}.`,
    );
  }
  const validRows: ContactImportParsedRow[] = [];
  const invalidRows: ContactImportInvalidRow[] = [];
  const seenEmails = new Set<string>();

  let duplicateRows = 0;
  const skippedEmptyRows = rawRows.length - indexedRows.length;

  for (let i = rowStartIndex; i < indexedRows.length; i++) {
    const row = indexedRows[i];
    const rawEmail = row.cells[emailColumnIndex]?.trim() ?? "";
    const normalizedEmail = rawEmail.toLowerCase();

    if (!rawEmail) {
      invalidRows.push({
        rowNumber: row.sourceRowNumber,
        email: null,
        reason: "Missing email",
      });
      continue;
    }

    if (!isValidEmail(normalizedEmail)) {
      invalidRows.push({
        rowNumber: row.sourceRowNumber,
        email: normalizedEmail,
        reason: "Invalid email format",
      });
      continue;
    }

    if (seenEmails.has(normalizedEmail)) {
      duplicateRows++;
      invalidRows.push({
        rowNumber: row.sourceRowNumber,
        email: normalizedEmail,
        reason: "Duplicate email in uploaded file",
      });
      continue;
    }

    seenEmails.add(normalizedEmail);

    let fullName =
      fullNameColumnIndex >= 0
        ? row.cells[fullNameColumnIndex]?.trim() || null
        : null;

    const profileData: Record<string, string> = {};

    if (hasHeaderRow) {
      for (let columnIndex = 0; columnIndex < row.cells.length; columnIndex++) {
        if (
          columnIndex === emailColumnIndex ||
          columnIndex === fullNameColumnIndex
        ) {
          continue;
        }

        const rawHeader = firstDataCandidate.cells[columnIndex]?.trim() ?? "";
        const rawValue = row.cells[columnIndex]?.trim() ?? "";

        if (!rawHeader || !rawValue) {
          continue;
        }

        const normalizedKey = normalizeProfileFieldKey(rawHeader);
        if (!normalizedKey) {
          continue;
        }

        profileData[normalizedKey] = rawValue;
      }
    }

    if (fullName) {
      profileData.full_name = fullName;
    } else {
      const firstName = profileData.first_name?.trim();
      const lastName = profileData.last_name?.trim();

      if (firstName || lastName) {
        fullName = [firstName, lastName].filter(Boolean).join(" ");
        profileData.full_name = fullName;
      }
    }

    validRows.push({
      rowNumber: row.sourceRowNumber,
      email: normalizedEmail,
      fullName,
      profileData,
    });
  }

  const totalRows = rawRows.length - rowStartIndex;

  return {
    fileType,
    rows: validRows,
    invalidRows,
    summary: {
      totalRows,
      validRows: validRows.length,
      invalidRows: invalidRows.length,
      duplicateRows,
      skippedEmptyRows,
    },
  };
}
