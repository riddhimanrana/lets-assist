import { test, expect } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Dialog } from "@/components/ui/dialog";
import { reviewPastedAddresses } from "@/lib/organization/invitation-delivery-addresses";
import type { InvitationHistoryRow } from "@/types/invitation";
import {
  BulkImportManualResultStep,
  BulkImportPreviewStep,
} from "./BulkImportResultSteps";
import {
  InvitationStatus,
  getEffectiveInvitationStatus,
} from "./PendingInvitationsTable";

const row: InvitationHistoryRow = {
  id: "fixture",
  email: "student@example.test",
  role: "member",
  status: "pending",
  created_at: "2025-01-01T00:00:00Z",
  expires_at: "2099-01-01T00:00:00Z",
};

test("paste deduplicates CSV and display names without extracting a different recipient from a malformed address", () => {
  expect(
    reviewPastedAddresses(`Maya <student+tag@EXAMPLE.test>; student+tag@example.test
Ari,ari@example.test
wrong@@example.test
missing-at-sign
<duplicate@invalid>, 'bad'@example.test@example.test`),
  ).toEqual({
    emails: ["student+tag@example.test", "ari@example.test"],
    duplicates: 1,
    invalid: [
      "wrong@@example.test",
      "missing-at-sign",
      "duplicate@invalid",
      "'bad'@example.test@example.test",
    ],
  });
});

test("an empty direct import reports rejected rows instead of successful delivery", () => {
  const html = renderToStaticMarkup(
    <Dialog open>
      <BulkImportManualResultStep
        result={{ total: 0, successful: 0, failed: 0, results: [] }}
        parseSummary={{
          totalRows: 1,
          validRows: 0,
          invalidRows: 1,
          duplicateRows: 0,
          skippedEmptyRows: 0,
        }}
        invalidRowsPreview={[
          { rowNumber: 2, email: "malformed", reason: "Invalid email format" },
        ]}
        onDone={() => {}}
      />
    </Dialog>,
  );
  expect(html).toContain("No valid contacts found");
  expect(html).toContain("Invalid email format");
  expect(html).toContain("malformed");
  expect(html).not.toContain("Invitations sent");
});

test("mixed sends point to saved invitations and keep malformed rows visible", () => {
  const html = renderToStaticMarkup(
    <Dialog open>
      <BulkImportManualResultStep
        result={{
          total: 2,
          successful: 1,
          failed: 1,
          results: [
            { email: row.email, success: true },
            {
              email: "other@example.test",
              success: false,
              error: "Unconfirmed",
              invitationId: "fixture",
            },
          ],
        }}
        parseSummary={{
          totalRows: 3,
          validRows: 2,
          invalidRows: 1,
          duplicateRows: 0,
          skippedEmptyRows: 0,
        }}
        invalidRowsPreview={[
          { rowNumber: 4, email: null, reason: "Missing email" },
        ]}
        onDone={() => {}}
      />
    </Dialog>,
  );
  expect(html).toContain("Invitation results");
  expect(html).toContain("Needs attention");
  expect(html).toContain("Missing email");
  expect(html).toContain("Unconfirmed");
  expect(html).not.toContain("delivered");
});

test("staff recipients must be reviewed explicitly before sending a file", () => {
  const html = renderToStaticMarkup(
    <Dialog open>
      <BulkImportPreviewStep
        emails={[]}
        skipped={0}
        fileName="roster.csv"
        role="staff"
        invitationDuration="1_week"
        isPending={false}
        onBack={() => {}}
        onSubmit={() => {}}
      />
    </Dialog>,
  );
  expect(html).toContain("Staff access");
  expect(html).toContain("roster.csv");
  expect(html).toContain("1 week");
  expect(html).toContain("Send invitations");
  expect(html).toContain("Checking file recipients");
  expect(html).toMatch(/<button[^>]* disabled=[^>]*>Send invitations/u);
  expect(html).not.toContain("0 people");
});

for (const validRows of [0, 1, 13]) {
  test(
    "a reviewed file displays its valid recipients and skip counts for " +
      validRows +
      " recipients",
    () => {
      const html = renderToStaticMarkup(
        <Dialog open>
          <BulkImportPreviewStep
            emails={["unrelated-paste@example.test"]}
            fileName="roster.csv"
            filePreview={{
              success: true,
              sample: Array.from({ length: validRows }, (_, i) => ({
                rowNumber: i + 4,
                email: "student" + i + "@example.test",
              })),
              invalidRowNumbers: [2, 3],
              summary: {
                validRows,
                totalRows: validRows + 2,
                invalidRows: 2,
                duplicateRows: 1,
                skippedEmptyRows: 0,
              },
            }}
            skipped={99}
            role="member"
            invitationDuration="1_week"
            isPending={false}
            onBack={() => {}}
            onSubmit={() => {}}
          />
        </Dialog>,
      );
      expect(html).toContain("2 rows skipped, including 1 duplicate");
      expect(html).toContain("Skipped rows 2, 3");
      expect(html).not.toContain("unrelated-paste");
      expect(html).not.toContain("student10@example.test");
      if (!validRows) {
        expect(html).toContain("No valid recipients found");
        expect(html).toMatch(/<button[^>]* disabled=[^>]*>Send invitations/u);
      } else {
        expect(html).toContain(validRows + " valid recipient");
        expect(html).toContain("student0@example.test");
        if (validRows > 10) expect(html).toContain("student9@example.test");
        expect(html).not.toMatch(
          /<button[^>]* disabled=[^>]*>Send invitations/u,
        );
      }
    },
  );
}

test("expiry and confirmation are independent. An unconfirmed email never reads as sent", () => {
  const expired = { ...row, expires_at: "2020-01-01T00:00:00Z" };
  expect(getEffectiveInvitationStatus(expired)).toBe("expired");
  for (const status of ["cancelled", "accepted"] as const)
    expect(getEffectiveInvitationStatus({ ...expired, status })).toBe(status);
  const html = renderToStaticMarkup(
    <InvitationStatus
      invitation={{
        ...expired,
        email_delivery_status: "pending",
        last_email_attempt_at: "2020-01-01T00:00:00Z",
      }}
    />,
  );
  expect(html).toContain("expired");
  expect(html).toContain("Email unconfirmed");
  expect(html).toContain("Resending is paused");
  expect(html).not.toContain("Email sent");
});
