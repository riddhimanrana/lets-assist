# Organization journeys and product priorities

The product promise for a school is simple. A student can find the right group,
volunteer and get credit. An organizer can reach the right students and explain
what happened to their hours. The following walkthrough uses fictional accounts.
Use the [isolated local environment](environments.md) with local mail capture.

## Demo for a school organizer

1. **Invite the class.** On a school profile, open **Invite**, download the join
   card and scan it on a phone. Show the school name and account before joining.
   Explain that membership and signing up for a project are separate steps.
2. **Recover from a mistake.** Open the same link again to show the existing
   membership. Replace the code and open the old card in a second account.
   A retired card should offer a way to enter the current code.
3. **Invite an individual.** Open **Invite by email**. Review a fictional roster
   containing a duplicate and an invalid address. Confirm the intended role.
   Compare the invitation status with the email status in **Invitation history**.
   Open the message from the local inbox while signed in to the wrong account,
   switch accounts and accept. See the [invitation guide](member-imports.md).
4. **Show the work.** Use **Projects** to find an opportunity. With two
   certificates for different shifts on one project, check that the student
   dashboard counts the project once and includes the hours from both shifts.
   Follow the club link back to the organization. As an organizer, filter the
   roster and export hours for those people and that date range.
5. **Plan for growth.** In **Settings → General → View organization billing**,
   compare the current estimate with a 125-member roster. Show which plugins
   need a quote. Only an active admin can review these costs. Use the
   [sandbox checklist](payment-boundary.md) for a separate payment test.

## Where people get stuck

| Journey           | Observed problem                                                                                                                         | Change in this branch                                                                                                                                                                         |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Find a school     | Directory and roster reads could stop at the API limit. A failed request could look like an empty group.                                 | Page reads in stable order, retain a student's own groups during discovery failures and offer retries. Search accepts a school name or @username.                                             |
| Join a group      | A signed-in link could enroll the wrong account without confirmation. A six-digit code could be mistaken for a class code.               | Show the group and account, accept formatted codes or local links, and check the reviewed group inside the join transaction. Keep school-specific class enrollment separate.                  |
| Share a code      | Different screens offered different sharing options. Replacing a code could leave a stale card circulating.                              | Share a school-bound link or printable QR card, check for concurrent changes and ask organizers to replace old cards. Keep codes hidden while reviewing email history.                        |
| Sign in           | Moving between login and signup could lose the original invitation. Forwarding a link could reveal imported identity details in the app. | Preserve the destination, limit the preview and recheck the signed-in mailbox and MFA requirements at acceptance. See the remaining data-access issue in the [register](cleanup-register.md). |
| Manage a roster   | A partial list, a failed hours read or a date cutoff can produce a misleading export.                                                    | Check completeness, keep staff data behind active roles, export the current filter and include the last selected day. Check administrator coverage when removing a member.                    |
| Check impact      | Multiple shifts could inflate project counts. Limited-period hours appeared to be lifetime totals.                                       | Keep shift hours, deduplicate project IDs within each club, label the reporting period and distinguish missing data from zero.                                                                |
| Set up the club   | Setup links dropped people at general settings. A lost plugin response could leave controls blocked or stale.                            | Link to the relevant section, recover persisted plugin state before retrying and preserve the existing installation and permission boundaries.                                                |
| Budget for a club | An admin could return to a different month, lose track of a payment or get stuck with an old checkout.                                   | Model headcounts without touching the roster. Confirm test payments from signed events, show frozen totals and let admins close an old session.                                               |

## What to investigate next

These are proposed improvements. Validate them with students and organizers
before expanding the product.

| Priority | Problem and proposed next step                                                                                                                                                                                      | Acceptance check                                                                                                                                              |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First    | Someone who receives a forwarded token can still use the database's direct bearer lookup. Move preview and acceptance reads behind a narrow server projection before retiring that policy in a coordinated release. | Test signed-out, wrong-account, matching-account and admin reads through the Data API. Contact fields stay restricted and previously issued links still work. |
| First    | An interrupted file send can leave the organizer unsure which rows ran. Add a resumable import receipt and a single active worker lease per job.                                                                    | Disconnect after provider acceptance, race two resumes, and reconcile counts without sending a second email.                                                  |
| Next     | After joining, a new student may still need a particular class or their first opportunity. Offer one next action based on the organization's enabled experience.                                                    | Test schools with and without class workflows, no upcoming projects, full shifts and private groups. A code alone never claims a historical record.           |
| Next     | An organizer may need to correct hours after a student uses a second address. Connect certificate details to a review request with evidence and a staff decision.                                                   | Show the student which shift was credited, pending or declined. Duplicate requests produce one review item.                                                   |
| Next     | Thirty newer drafts can push a sent announcement out of the history window. Add a paged sent-only view that preserves provider receipts.                                                                            | With 30 newer drafts, find an earlier queued email and distinguish accepted, delivered and unconfirmed states.                                                |
| Later    | Large schools still download complete bounded lists before local filtering. Move search and sorting to the server when measured latency warrants it.                                                                | Compare first usable results at 100, 1,000 and 10,000 records. Search, count and exports must agree across pages.                                             |

For a pilot, measure completion from code entry to confirmed membership, time
to the first project signup, and the share of imports needing a retry. Separate
returning members from new joins. Keep codes, invite tokens, addresses, student
names, search strings and raw invitation URLs out of analytics. No new analytics
or provider configuration is included here.
