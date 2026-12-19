# Product walkthrough and review

Use this guide to exercise the platform from the public page through an
organizer’s first event and a volunteer’s service record. It covers the
73 page routes and groups the 64 HTTP handlers by the features they support.
The [cleanup register](cleanup-register.md) tracks fixes. Route coverage
describes the code reviewed. [Testing and acceptance](testing.md) explains
which checks run against fixtures and which require a deployment.

## First visit

1. Open `/` signed out. Choose **Find a volunteer project** for the live
   feed, or try a fictional beach cleanup shift and check its duration.
   See the sample certificate under **See how volunteering works**. The example makes no reservation.
2. Choose **Explore the organizer dashboard**. Review a project, switch
   sections, try a plugin, read its requested permissions, pause it and
   reset the example. **View all** should keep keyboard focus in Projects.
3. Start a project or set up an organization. An organizer can ask about
   setup at `/contact`. The form opens a draft in the visitor’s email app.
   Copying the draft works when no mail app is configured. Neither action
   confirms a send.
4. Open `/help` or `/faq` for the next step. Open
   [the account guide](../../app/help/articles.ts) at
   `/help#getting-started-account` and return with the Back button.

The [sample dashboard](home-demo.md) is a separate optional preview.
`/preview/home-demo` remains unavailable in Production. The comparison on
the public page uses a two-hour booking with a 90-minute attendance record.
Review [the linked provider documents](<../../app/(landing)/_components/ComparisonSources.tsx>)
when the comparison changes. Keep the examples, recognition, testimonials,
privacy terms, service terms and acknowledgements distinct from live usage
or customer counts.

## Volunteer and account journeys

| Start                                                                 | Check the result                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Login, signup and signup success                                      | An invitation survives an account switch, email confirmation, Google sign-in or an MFA challenge. Completing sign-in returns to review. Only confirmation can accept the invitation.                                                                                                                                                                             |
| Email expiry, verification success, password reset and sign-in errors | Offer a fresh start in the same browser. Keep a validated local destination. Provider text, staff reasons and recovery sessions stay out of other accounts. A failed reset leaves a safe retry path.                                                                                                                                                             |
| Home and dashboard                                                    | Tell a failed read from an empty feed. Keep upcoming shifts, reports, logged hours and service goals tied to the current account. Distinguish self-reported time from organizer-issued records.                                                                                                                                                                  |
| Projects, project details and personal lists                          | Search and filter the list before loading the map. Check open spots against active signups. Open a shift, add it to a calendar and return to the same project. An unlisted link stays out of discovery.                                                                                                                                                          |
| Guest receipt, confirmation and attendance preparation                | Open the mailed link twice. Both previews leave the signup pending. Review shifts in the project’s time zone and confirm once. After a resend, the earlier tab must refuse a stale confirmation. A confirmed guest can return to the receipt and ask the organizer about missing time.                                                                           |
| Certificates and public verification                                  | Filter and sort the entire available history. Open an individual certificate, print a selection and export the intended records. The public verification view exposes a narrower record.                                                                                                                                                                         |
| Public profile, profile and privacy                                   | Check the public page and its share image after changing visibility. A member can decline a public listing and keep their membership. Preserve unfinished edits during preference changes.                                                                                                                                                                       |
| Notifications, plugins, calendar and organization email preferences   | Separate personal feed choices, in-app or email preferences, calendar connection and organization subscriptions. Hiding posts never changes an organization installation.                                                                                                                                                                                        |
| Account authentication, security and logout                           | Keep existing MFA, account export, logout and confirmation controls. Transfer the last active administrator role before closing an account. Verify that restricted accounts sign out without placing a private reason in the URL. Try a saved action after a second device enables MFA or revokes access. It must fail safely until the account can be verified. |

## Organizers

| Start                                          | Check the result                                                                                                                                                                                                                                                        |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Organization directory and join                | Look up a group or enter a code. Confirm the group you saw, including after navigating back. A reassigned code cannot join you to a different organization.                                                                                                             |
| Trusted Member and organization creation       | Resume a pending application or continue after approval. Retrying creation with the same request returns one organization, its join code and its administrator. The database enforces the creator quota under contention.                                               |
| Overview, project schedule and activity report | Work through setup, dismiss or restore it, check staffing and go directly to projects that need help. Test the empty state and a large group. Navigating to a different tab should not load the entire members list.                                                    |
| Members, legacy member management and settings | Search active members, inspect their hours and export the selected scope. Check staff permissions before acting. Inactive admins do not count toward the last-admin check.                                                                                              |
| Invitations and contact imports                | Preview columns and errors, select recipients, review a batch, reconcile uncertain results and retry only eligible sends. Test [member imports](member-imports.md) and [delivery](invitation-delivery.md) separately. A provider receipt cannot confirm inbox delivery. |
| Staff link and invitation review               | An administrator can generate, replace or revoke a link. A second tab must reload stale link state. A visitor can inspect a link without changing membership.                                                                                                           |
| Outreach, moderation and email preferences     | Check audience, opt-outs, preview and history before sending. Read a saved result after an interrupted response. Organization moderation and platform review have separate permissions.                                                                                 |
| Plugin catalog, settings and plugin routes     | Search capabilities, review scope and distinguish entitlement, installation, selected release and runtime health. Test owner-enforced settings, paused installs, updates and personal opt-outs. See [plugin access](plugin-install-guide.md).                           |
| Billing                                        | Keep the existing [payment boundary](payment-boundary.md). The sandbox simulates a payment. It cannot start a live subscription.                                                                                                                                        |

## From a first draft to reviewed hours

1. Start at `/projects/create` with a blank project, park cleanup,
   community food drive or school fair. Review dates, roles, capacity,
   visibility and waiver fields before publishing. Automated suggestions
   still require organizer review.
2. Resume from `/projects/drafts` or edit a live project. Open the same
   draft in two tabs. An old edit must be recoverable as a copy, and
   retrying a successful publication must lead to the original project.
   Review the audience on the published page before announcing it.
3. Use Signups to handle approvals and contact volunteers. A prepared
   message still needs to be sent. The printed roster should include
   the complete filtered result in the project's time zone.
4. In Attendance, try a guest and a signed-in volunteer. On the volunteer’s
   project page, choose between upcoming shifts with a keyboard or by touch.
   Follow a check-in link before scanning. It can select a recorded session
   but cannot mark someone present. Check the project’s clock during a shift
   and the recorded checkout after leaving early. Repeating a checkout
   preserves the original time. Print a paper sheet, review any extracted
   signups and resolve missing times in Hours. Signup-only projects do not
   award hours.
5. Publish reviewed hours. Check certificate history, the member's
   report and the CSV. A PDF, an email attempt and an inbox delivery
   have independent outcomes.
6. Read project feedback and try the emailed review and unsubscribe paths
   with synthetic links. A preview or link scanner must not submit a rating.
   Keep private project comments separate from the
   [platform feedback inbox](post-project-suite.md#platform-feedback-inbox).

See [attendance, hours and exports](post-project-suite.md) for limits,
authorization, time windows and correction paths.

## Administration, integrations and background work

- On the admin overview, review trust applications, organizations, user
  access and plugin access separately. Search past the first page, then
  compare decisions in two tabs. Recheck access before acting on feedback,
  reported content or waivers. A stale review cannot overwrite a newer one.
- Existing banner, notification and moderation tools retain separate
  audiences. When a volunteer applies for Trusted Member access, check the
  pending queue and the reviewer’s inbox. Two applications within an hour
  share an unread alert. A retry leaves the count unchanged. Opening the
  alert takes the reviewer to the queue, which also shows submissions if
  an inbox was unavailable.
- Keep the [public plugin boundary](../architecture/plugins.md). The
  embedded workspace, application and service have different deployment
  requirements. Production installations and paid access never follow from
  a demo. The archived guardian route is a compatibility path and has no
  offered plugin.
- The account and provider handlers cover login, username checks, data
  export, identity linking, calendar access and revocation. The project
  and organization handlers cover discovery, signups, time records,
  verification, waiver files, imports, reports and reviewed AI suggestions.
  Retain provider receipts, eligibility checks and
  [data boundaries](../architecture/data.md) on these paths.
- The other handlers serve status, previews, reports, moderation, signed
  callbacks, unsubscribe confirmations, guest receipt operations and
  scheduled work. The 20 scheduled routes include follow-ups, cleanup,
  imports, publication, exports and plugin jobs. The local cron probe
  checks routing and refusal without dispatch. It cannot establish delivery,
  scheduler health, provider authorization or production data quality.

## What to test with first-time users

Start with the two promises at the top of the page. Give people a fictional
event and let them choose their next step without coaching. Record where
they get stuck and whether they finish. These are proposed usability checks.
This change adds no visitor tracking.

1. **Can a volunteer tell what they signed up for?** Ask someone to try
   a sample shift, find a real listing in the test environment, sign up and
   find the confirmation again. Check whether they can explain the difference
   between a reservation, a check-in and an issued certificate.
2. **Can a new coordinator fill a shift?** Ask them to create a club, invite
   a teammate and publish a project. Time the path to the first shareable
   project. Check whether a second person can join the right shift and
   whether the organizer can find and correct their hours.
3. **Can an administrator decide whether to use a plugin?** Ask them to
   explain which permissions it needs, who can turn it on and whether
   hiding it personally changes access for the club. Review any wrong
   answers before adding more installation options.

Keep demos, accidental visits, retries and duplicate submissions separate
from completed signups. For a future comparison, use eligible visitors in
the same time window and separate volunteer and organizer outcomes. Keep
names, addresses, tokens, attendance and free text out of measurement data.

## Local measurements

The pinned Turbopack manifest counts each shared script once per cold
route. Two local builds on the same Mini used the preview CI settings and
no local credentials. Compare Development revision `8d269da0` with the
updated platform at `43e2213d`. The figures estimate initial JavaScript in KiB gzip.

| Route                    | Development | Updated |
| ------------------------ | ----------: | ------: |
| Landing                  |       625.2 |   458.4 |
| Organization             |       923.6 |   602.8 |
| Organization plugin root |       897.2 |   578.6 |
| Volunteer home           |       507.7 |   481.6 |
| Project search           |       510.5 |   488.4 |
| Project details          |       571.5 |   566.2 |
| Profile settings         |       492.8 |   499.0 |

Of 69 comparable routes with dedicated page scripts, 22 dropped by at least
1 KiB and five grew by at least 1 KiB. The largest increase was 6.2 KiB on
profile settings, which now include membership visibility controls. The
largest reduction came from loading chapter workspaces when needed. Peak
font preloads dropped from 308.5 to 137.7 KiB.
These estimates exclude later interactions and say nothing about server
latency, visitor conversion or delivered email. Reproduce with
`bun run build` and `bun run perf:routes`. Keep local, hosted Development and
Production evidence separate.
