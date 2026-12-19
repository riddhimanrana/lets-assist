# Invite members from a list

Open your organization, then choose **Settings → Invitations → Import members**.
An active organization administrator can send invitations. People join when they
accept a link with the invited email address.

## Prepare the list

Download the [CSV template](../../public/templates/member-import-template.csv)
or choose **Download CSV template** in the import window. Use a single email
column. Names are optional. For example, this fictional sheet has two contacts.

```csv
email,name
first@example.test,First Example
second@example.test,Second Example
```

CSV, XLSX and XLS files use the first worksheet. The parser accepts up to
15 MB, 25,000 data rows and 256 columns. A hosting or proxy upload limit
can be smaller. Split a large file if the upload fails. Use a simple header
such as `email`, `email address`, `e-mail` or `mail`. If you omit headers,
put the email in the first column and the name in the second.
Keep a single address per row. Avoid merged cells. Separate first and last
name columns are combined when a full name is absent.

Other named columns may be saved as profile fields on an invitation. **Remove
unnecessary columns before uploading**, especially internal notes, student
records or contact details that the person has not agreed to share.

For a short list, use **Paste emails**. You can paste addresses separated by
commas, spaces, semicolons or line breaks. Display names such as
`First Example <first@example.test>` are supported. This option uses only
the addresses.

## Review and send

1. Choose **Members** or **Staff** and an invitation lifetime of one week
   or one month. Staff can view member hours and manage volunteers.
2. Choose **Review file** or **Review emails**. A file review checks the
   first sheet against the organization’s members and pending invitations.
   It shows up to ten new recipients and up to ten nonblank skipped rows.
   The counts cover the full sheet. Open the skipped rows to see row numbers
   and reasons. Pasted lists show unique valid addresses. Existing members
   and pending invitations are skipped when processing.
3. Check the organization, role, number of recipients and expiry. Choose
   **Back** to make changes. A file preview creates no records and sends no
   email. If you see two possible email columns, remove the one you do not
   intend to use.
4. Choose **Send** only when the list is correct. The server checks access,
   file contents, role, expiry and eligibility again for reviewed uploads.
   Review the file again if these have changed.
5. Keep the window open while a queued import runs. Closing the window can
   stop later batches. It cannot undo invitations that are already saved.

## Check results

In **Invitation history**, search by part of an email address, or filter by
invitation status. A pending invitation is waiting for acceptance. The separate
email status shows whether the provider accepted the message for sending.
Provider acceptance does not prove inbox delivery.

- **Unconfirmed** means an attempt may already have reached the provider.
  Check the delivery record before any further attempt. See
  [invitation delivery](invitation-delivery.md).
- For a known failure, correct the cause. An administrator can choose
  **Resend** and review the recipient and new expiry before confirming.
  This replaces the old link immediately. A delivery failure will leave
  the previous link unusable.
- If batching stops, check history before resuming. A competing worker owns
  a batch until it finishes or its ten-minute claim expires. Refresh before
  trying to resume an interrupted job.
- To withdraw open links, select the invitations on the current page and
  choose **Cancel selected**. Review the count before confirming. An already
  accepted invitation cannot be cancelled. History remains available.

Use fictional data for local testing. The browser test intercepts the final
send. The server tests use a simulated email transport. Neither checks a
recipient’s mailbox.

## What the recipient sees

An open invitation shows the organization, intended role and invited address.
The address can fill the sign-in and signup forms. Imported names, phone
numbers and extra columns stay off those forms. The person can switch forms
and return to the same invitation. They need the invited account to accept.
Only after acceptance does the importer try to fill missing profile details.

A separate **Staff invite link** works for anyone you share it with. Use an
individual invitation when only a specific email address should receive access.
A staff link opens a review with the organization and signed-in account.
**Skip for now** leaves membership alone. Revoke a shared link or generate a
new one to stop people using the old one.
