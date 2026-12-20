# Inviting members by email or spreadsheet

## Choose how people join

- **Students and volunteers** can use the six-digit organization code or a QR card. Anyone with that code can join as a member. A school class code has a separate entry point.
- **An individual student or staff member** can use an invitation tied to their email. For staff, check each recipient carefully. Everyone who accepts a staff invitation gets management access.
- **A class roster** works best as a CSV or Excel file with one contact per row. Choose the membership role for the whole batch. Split members and staff into separate batches.

## Review before sending

1. As an active administrator, go to **Settings → Invitations → Invite people**.
2. Choose the role and how long the link should last.
3. In **Paste emails**, enter up to 100 unique addresses and choose **Preview**. For **File upload**, choose a CSV, XLSX or XLS file and select **Review import**.
4. Check the role, expiry and addresses. File review shows counts, a sample of up to ten valid addresses and the first skipped row numbers. Duplicates are included in skipped rows. No invitation has been created at this point.
5. If the sample is wrong, go back and correct the file. Review the replacement before sending. For a large or sensitive batch, verify the complete email column in the source file.
6. Confirm the send and keep the page open while it runs. Existing memberships and pending invitations are checked at send time, so fewer emails may be accepted than the number of valid addresses.

## Prepare a file

The upload panel includes a blank CSV template. Put the recipients on the first worksheet. Use one explicit `email` column. A `name` column is optional. Avoid merged cells. Leave out personal data that is unnecessary for the invitation.

```csv
email,name
lea.kim@example.org,Lea Kim
noah.chen@example.org,Noah Chen
```

The parser recognizes common headings such as `email address` and `mail`. If two columns look like recipient addresses, keep just the one you intend to use and label it `email`. For headerless rows, put email first. An address that contains `mail` is still a recipient. Addresses are trimmed, lowercased and deduplicated.

For a short list, paste addresses one per line or separate them with commas or semicolons. The following formats also work.

```text
Maya Patel <maya.patel@example.org>
jordan@example.org
Ari Singh, ari.singh@example.org
```

## Follow up

Open **Invitation history** and search by email. The invitation and its email have separate statuses.

| What you see      | What to do                                                                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Pending           | The recipient still needs to accept. Check the email status before sending a reminder.                                                           |
| Email sent        | The provider accepted the email. Ask the recipient to check the right mailbox and spam folder. Inbox delivery is unverified.                     |
| Failed or skipped | Check the address and the reason under **Needs attention**. Resolve it before resending.                                                         |
| Unconfirmed       | The send may have succeeded. Check with the recipient before taking further action. Automatic resending is blocked to prevent duplicates.        |
| Expired           | Use **Expired** to find the address. A reminder renews the existing link only after provider acceptance and successful recording of that result. |
| Cancelled         | The link no longer works. The history remains available. Existing memberships are unchanged.                                                     |
| Already a member  | Check **Members** for the current status and role. An inactive account needs review.                                                             |

If someone opens a link with the wrong account, choose **Switch account** and
sign in using the address that received the invitation. Treat invitation links
as private. Never forward a staff link to a class or include a token in a
support request.
