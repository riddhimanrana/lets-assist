# Final schema manifests

Releases through migration 622 retain their historical catalog builders. Release
625 selects a complete manifest by its exact migration-ledger digest. Its runtime
query does not reconstruct or rewrite a predecessor catalog.

`final-schema-inventory.sql` reads definitions and permissions from `public`,
`plugin_data`, `app_private`, and delegated-auth `private`. Extension-owned functions and relations are
excluded. The manifest stores object identities and hashes, never function bodies,
student records, or provider credentials. Relation hashes include full policy
expressions and roles, not only policy counts. ACL entries sort by named roles,
privilege, grantor, and grantability. Policy roles sort by name rather than OID.
Default privileges for postgres and runtime roles and sequence definitions are
captured; sequence values are not. Supabase-admin default privileges are
provider-owned and excluded. Existing repository table ACLs remain fully checked,
including grants made by provider roles. The retention cron definition is
included; other environment-specific cron endpoints are excluded.

To prepare another release:

1. Replay the entire candidate ledger in an owned isolated database. Run its
   database and authorization tests before capturing the inventory.
2. Capture before installing local fixture helpers, or use the exact teardown
   from `scripts/local-dev/seed-hosted-development.mjs`. The generator refuses
   those helpers; the runtime inventory never silently excludes them.
   Run the inventory SQL read-only, wrapping its rows with `SELECT json_agg(row)
FROM (<inventory SQL>) row`. Save the result outside tracked directories.
3. Run `node scripts/production/generate-final-schema-manifest.mjs <repository>
<inventory.json>` and review its output against the preceding manifest. Every
   changed, added, and removed object needs a migration explanation. Never use a
   hosted drifted database as the source of expected permissions.
4. Save the reviewed manifest and register its exact ledger digest in
   `acceptedCatalogQuery`. A schema-neutral signed publication can reuse the same
   object inventory with its new ledger binding after validating the publication.
5. Verify the new catalog on the clean replay. Compare it against hosted
   Development before promotion. Explain any mismatch rather than regenerating
   expectations from the mismatched environment.

The query compares actual and expected inventories in both directions. Unexpected
objects, missing objects, and changed fingerprints fail the release. The inventory
SQL itself is hashed in the manifest so a changed capture contract requires review.
The retired-class join-code and retention-policy data gates remain explicit.
Release checks still separately verify the ledger, staff preference entrypoint,
write posture, signed plugin release, worker controls, and deployment selection.

The 625 inventory was captured after a clean replay of all candidate migrations.
Local fixture helpers were removed inside a rollback-only transaction before
capture. Hosted comparison remains a separate release check.

Release724 repairs scheduled platform attendance with one private selected-session
parser and two replaced canonical worker definitions. The pre-alias clean
PostgreSQL17.11 replay applied all724 migrations;500 pgTAP files and12,991
assertions passed, including45 attendance/authorization regressions. The current
alias correction adds six synthetic cases for all stored schedule ID forms; its
full replay remains a release gate. The pre-alias inventory capture used
the exact local-fixture teardown in a rollback-only transaction. The revised
helper fingerprint was recomputed from its PostgreSQL definition, owner and ACL;
a full inventory comparison is still required. Release724 adds only
`private.project_attendance_slot_window(uuid,text)` and changes only
`public.process_automatic_check_ins()` and `public.process_automatic_check_outs()`;
every other723 object fingerprint remains identical. No attendance, certificate,
point, client-role grant or cron definition is changed by the migration itself.
Hosted comparison, the full application/browser gate and Production acceptance
remain separate requirements.

Release 725 applies the repeatable pending-point claim repair after all 724 v4
migrations. The pre-alias clean isolated PostgreSQL 17.11 replay passed 501 pgTAP
files and 13,011 assertions. The canonical catalog query returned `1` on that
replay; the alias correction requires a fresh full replay and catalog check.
The inventory changes only the point-submission begin function, the activity
award assertion, and the point-submissions relation/index; it adds or removes
no catalog object. This is the v4 ledger and relation fingerprint, distinct
from the isolated Production 688 path. Hosted Development comparison, full CI,
and visual acceptance remain separate gates.

Release 727 extends certificates with a validated event timezone and appends
display timezone fields to the two certificate read-model views. Its initial
owned clean PostgreSQL 17.11 replay passed 502 pgTAP files and 13,040
assertions. The
reviewed 1,441-object inventory adds only
`private.enforce_certificate_event_timezone()` and changes only
`public.certificates`, `public.certificate_verification_read_model`, and
`public.user_certificate_read_model` relative to release 725; no object is
removed. The manifest binds ledger digest
`41e425279139fea40028f2c46586b074f188743ee38ff5a2f08101aa851d0b5b`.
A second new owned replay returned `1` from the complete isolated release
catalog query after registration. Hosted Development comparison, full CI, and
visual acceptance remain separate gates.

Before v4 promotion, the undeployed 725 candidate migration was aligned byte
for byte with the already deployed Main points repair (SHA-256
`694673006e4a8b1d34e7d57469a7c96b41eb50d789c75d613c8c45a876380a00`).
Fresh 725 and 727 prefix replays each passed the 33-assertion points regression;
the 727 prefix also passed its 23-assertion timezone regression. Their
recaptured manifests changed only the pending-point authority function from
the earlier candidate fingerprint to Main's `00cb6983044aba50bc99a777acf3c66b`.
The existing 725 and 727 ledger selectors did not change because the migration
versions did not change. No deployed migration bytes were modified.

Release 728 rejects `Factory`, which PostgreSQL 17.11 lists as a timezone but
the pinned Node ECMA-402 formatter rejects. Its forward migration fails for
existing `Factory` rows pending review rather than modifying stored instants.
A clean diagnostic replay passed 502 pgTAP files and 13,048 assertions. After
adding explicit ACL statements to the replaced trigger, a separate exact-byte
replay passed the 33-assertion points and 26-assertion timezone tests. Its
reviewed 1,441-object inventory changes only
`private.enforce_certificate_event_timezone()` from the recaptured 727
inventory, with no additions or removals. The 728 ledger digest is
`b54353c4317401b5fcac6245b19b3fcf18fd24fde9d1fa50d7e100f54207101c`.
A further fresh owned replay returned `1` from the complete isolated release
catalog query after registration. Hosted Development comparison and full
integrated CI remain separate gates.

Release 729 pins the checked-in certificate formatter timezone set at both the
API and direct-write boundary. It refuses any preexisting unsupported zone for
review and never rewrites timestamps. Its 1,441-object expected inventory
retains every 728 identity and fingerprint except
`private.enforce_certificate_event_timezone()`. The replacement fingerprint was
measured in a temporary PostgreSQL 18 catalog after that same catalog reproduced
the reviewed 728 PostgreSQL 17 fingerprint exactly. Ledger digest
`5683053e8fc69f99c841ece8d1c0f8447dba68a933369692a94ae1fc0703e90c`
selects this candidate manifest. The clean PostgreSQL 17 full replay, pgTAP,
complete catalog comparison, hosted Development and visual acceptance remain
release gates; the temporary catalog check is not a substitute for them.

Release 744 follows the reviewed 742 hours classifier with two migrations that
apply together. `20261209195215_organization_event_outreach` is additive: it
adds eight `app_private` outreach tables, the `outreach_receipts_id_seq`
sequence, the `app_private.outreach_projects` view, two `app_private` helper
functions and seven service-role-only `public` outreach RPCs. Every new relation
has row level security enabled and no browser-role grants.
`20261213223000_hold_outside_schedule_hours_sessions` replaces only
`public.claim_due_hours_publications(timestamptz,integer)`, with the same
signature and service-role-only grant. The inventory was captured from a clean
owned isolated replay of all 744 migrations in CI (the same unseeded stack the
database-validation job uses). Against 741 plus the 742 classifier digest it
adds those 19 objects, changes only the claim function, and removes nothing.
The manifest binds ledger digest
`b9d828781ff9b32ad19f9f1c139a0bfae4756e911af92dbf1d14c7e47235f2fa`; 743 alone
has no accepted catalog, and the classifier's Production ledger receipt is
still required. This registers the catalog only; it does not approve either
migration for the online forward-migration lane. Hosted Development comparison,
full CI and visual acceptance remain separate gates.

### Reviewed 748 catalog

The clean unseeded 748 replay contains 1,527 objects. The historical 744
catalog has 1,514. The delta in `final-schema-748-changes.json` adds thirteen
objects and replaces one. No object disappears.

- 745 adds three private sandbox billing relations and two service-only billing functions.
- 746 adds the actor check and report status helper in `app_private`, plus the
  queue snapshot, moderation page and trusted application decision functions.
- 747 adds `claim_due_hours_publications_v2` and `grant_trusted_membership`.
  The only replaced identity is the original claim function. The compatibility
  wrapper preserves the previous response while the newer classifier holds
  outside-schedule sessions.
- 748 adds `enforce_admin_content_action`, a service-only, row-locked transaction
  for the moderation decision, its content effect, the audit flag and any
  permitted owner notice. Project moderation limits discovery and signups.
  Cancellation and its frozen volunteer audience remain organizer actions.

The full manifest, including its final newline, hashes to
`365b5b0c4abf4c10df1c0f469222080a5282c23d627cce86ed660986a4ac1217`.
The ledger digest is
`e837e595fcdda16b0961c3fa7cc1796c442ce2725bf272c91cc1f735e29a685e`.
The isolated capture excludes the synthetic seed helpers only within a
rolled-back transaction. The 741 inventory and controller remain frozen.
A separate rehearsal upgraded a disposable 742 database, rejected a grant
change, reconciled an interrupted response and verified all six stored SQL
receipts against the same final catalog. See the [release procedure](../../docs/development/deployment.md#admin-and-hours-release-742--748).

### Reviewed 749 catalog

A clean isolated replay of all 749 migrations retains all 1,527 application
objects. Only `function:app_private.guard_project_asset_object_delete()`
changes, from `0a6b9971226e7f80d496342b1ad6e7a3` to
`b3f10c14d7e821c35950ef5f02675ebc`. The inventory file SHA-256 is
`72fd8be1ec3a00ab71629299c73e1b781fa2ae20b80149b25ce1c94976f9088b`.
The ledger digest is
`adca0437afa6f2211f869f02f2280c78e62f06300f305b50f9c0f5783002e73a`.

Provider-owned Storage policies are checked separately. The 21-policy
contract changes from `20e8c7d6bee8e6de48c1cab4343e12fe` to
`96687b5965adf8d824d5c37706cc4c2e`. Two project UPDATE policies are
replaced by SELECT for a current organizer's own uploads. No new callable
function or table grant is introduced. The rehearsal rejects a broadened
policy and a new browser grant, confirms rollback, then verifies a lost
commit response against the stored migration. See the
[release procedure](../../docs/development/deployment.md#linked-project-files-748--749).

### Reviewed 750 catalog

The [reviewed change list](final-schema-750-changes.json) replaces exactly
23 digests from 749 and adds thirteen functions, a private table and a
private view. The complete inventory has 1,542 objects. No object is dropped.

- The service-only `confirm_reviewed_guest_signup` runs with the caller's
  privileges. It locks the guest row and checks the current token, project
  and pending shifts against the guest’s selection. It delegates waiver
  and capacity checks to the existing confirmation transaction. Opening the
  email preview is read-only. A repeated confirmation retains the receipt.
- The new feedback queue and decision functions accept only service calls
  with a current platform administrator. A private table and view separate
  review state from the original submission. A trigger on `public.feedback`
  clears the private review when the author edits the reviewed fields.
  Existing submissions keep their content. Author-editable labels cannot
  establish a prior decision, so these items return to pending review.

- The service-only `review_organization_staff_invite` uses the existing
  account, membership and organization locks. It checks the active admin,
  issuer, operation and version reviewed in the open dialog. A stale
  replacement or revocation leaves the current link intact. The version is
  a short-lived comparison for an open page. It grants no access.
- A pending invitation with a matching token and future expiry grants an
  anonymous caller access to seven preview columns. The compatibility view
  keeps its shape and returns null for uploaded fields. The authenticated
  policy requires an active administrator or a token paired with the current
  confirmed recipient. Only that recipient can recover their own acceptance.
  The private identity check reads the current account. Its execution grant
  is limited to authenticated callers, and the relation grant catalog
  records the narrower anonymous projection.

- The service-only `create_organization_with_admin` inserts the group and
  first active administrator in one transaction. Repeating the same request
  returns the original group. Only the database owner can call the new
  private eligibility helper directly. The existing RLS helper checks the
  caller and uses the same quota lock. Browser writes cannot backdate rows.
- The service-only `join_confirmed_organization` rechecks the exact
  organization and code under lock before calling the existing enrollment
  operation. Reassigned codes cannot enroll visitors in a different group.
  Existing memberships retain their status and role on retry.
- The service-only `admin_queue_notification_recipients` returns the
  IDs of eligible reviewers using current server-managed roles. Banned,
  deleted and closing accounts are excluded. No browser role gains access.
- An authenticated applicant’s pending insert now records an in-app alert
  in the same transaction. The private trigger checks each reviewer after
  acquiring their inbox lock and rebuilds an unread 60-minute batch without
  contact details. Staff grants, decisions and repeated inserts do not send
  alerts. One unavailable inbox logs a warning and leaves the application
  and other inboxes intact. Reviewers should still check the pending queue.
- Member removal shares the role-change lock and requires another active
  administrator. Nine tables restrict access to the intended organization
  and role. The member identity trigger protects personal listing preferences.
  Both directory views and public membership policies require a visible,
  active, opted-in membership. The private directory predicate keeps
  protected chapter rosters out of public listings even when an organization
  has enabled its general member list. Its only result is the public flag.
- The service-only `record_organizer_attendance` reuses the project management
  lock. It records a single server timestamp for a live, eligible signup.
  Checkout is capped at the end of the shift. A retry returns the first saved
  time. The separate correction path retains its audit and revision checks.
- The existing service-only occupancy projection matches project visibility.
  Active members can read aggregate counts for published member projects.
  Inactive roles confer no access and staff delegation applies to drafts.
  The server still supplies the authenticated viewer and validates every ID.
- The two trusted membership triggers scope their profile write to the
  trigger call. An application cannot leave permission open for later
  statements. Account deletion can clear the profile for an applicant or
  an approved member. Both triggers keep their existing invoker grants.

The complete inventory SHA-256 is
`e063461455ae72b3df1757308ee77882913179efb38a2964d3da08d5d1da4941`.
The ledger digest is
`1a91be6ff24a52738e6690c527c326b086176f30b1237bd9df4ce64f8b34ed39`.

The release rehearsal widens the import row policy inside the transaction
and requires rollback to the exact 749 receipt. The successful run drops
the response after commit and reconciles the saved SQL without a second
write. See the [release procedure](../../docs/development/deployment.md#active-organization-access-749--750).

### Historical release 626

Release 626 keeps the same reviewed object inventory and binds it to the next
ledger digest. Its forward migration removes a Production-only invitation DELETE
policy that never existed in the clean replay. Browser roles already lacked the
table DELETE grant, so this corrects schema drift without widening access. The
permission regression exercises anonymous, authenticated, and service-role SQL.

Release 627 publishes signed DVHS CSF 1.2.57. Its migration inserts the signed
version and conditionally advances the catalog latest-version pointer. It changes
no schema objects or organization installations. The 627 manifest therefore keeps
the verified 626 object inventory and capture-contract hash, with only the reviewed
migration-ledger binding changed.

Release 628 changes only the seven-argument attendance commit base function. The
clean replay inventory must differ from 627 at that one function identity only.
Existing attendance rows bypass insert guards; authorization, evidence validation,
conflict handling and receipt behavior remain part of the database workflow tests.

Release 631 was captured after a clean isolated replay and 9,990 passing database
assertions. Local fixture helpers were removed only inside the capture transaction,
which was rolled back. The inventory adds eleven functions and changes nine
function definitions and nine relations. It removes no objects.

Migration `20260920180915` adds hold and mapping-version guards, an approved-review
token, automatic staging leases, and applicant counts. Its relation changes are
the decision mappings, releases, stages, and sync rows. Migration `20260920181255`
adds future-only connection, access, and decision notification triggers and updates
sender identity and recipient checks. Its relation changes are communication
campaigns, profile accounts, class memberships, applications, and organization
members. Migration `20260920181754` changes import readiness and overwrite refusal
and adds meeting-scoped preview and attendance counts. These migrations do not
rewrite student records or send historical notices.

Release 654 adds the owner-only prebuilt snapshot queue function and changes the
destination snapshot and export trigger functions. The clean local inventory
changes exactly those three identities and removes no objects. Focused controller
tests bind the inventory to the 654-entry ledger and verify that the forward
controller writes no chapter data. The historical release fixture now includes
this reviewed migration.

Release 655 changes only the function-level timeout on the reviewed term-release
RPC. The clean replay inventory retains every object and ACL. The controller
binds that single changed function to the exact migration and ledger digests.
Ordinary role and database timeout settings remain unchanged.

Release 657 adds the semester activity layout mutation and two section/order
relations. It changes the opportunity relation, both directory status projections,
and the personal Calendar source authorization function. Its clean replay changes
exactly these seven identities and removes no objects. Local fixture helpers were
removed using the authoritative teardown inside a rolled-back capture transaction.
The mutation retains server-only execution, checks officer permissions, serializes
semester edits, and records a fingerprinted receipt. The migration changes no
existing student decisions, evidence, membership, or delivery records.

Release 658 publishes signed CSF 1.2.73. Its generated migration writes only the
signed version and catalog pointer. It changes no schema objects or chapter
installations, so it retains the verified 657 inventory with the new ledger
binding. The signature, source ancestry, release bytes and publication statements
were verified before integration.

Release 673 adds seven submission-deletion functions and two temporary cleanup tables.
It changes the submission audit guard and Storage cleanup queue trigger. The reviewed
inventory changes exactly those eleven identities. The provider-owned Storage table
stays outside the shared catalog; the release query separately verifies the exact,
enabled CSF upload trigger. The migration deletes no existing claims on deployment.
Member actions remove their eligible claims and complete physical proof cleanup.

Release 677 publishes signed CSF 1.2.81. The reviewed migration writes only the
signed version and catalog pointer, with no schema or organization-install change.
It retains the verified 676 object inventory and binds it to the new ledger.
Focused controller tests verify the exact publication statements and retry fence.

Release 678 changes the member deletion and both Sheet queue functions. Queue creation
shares the deletion lock, and cleanup scopes records by kind. Its clean
replay inventory contains the same object identities as 677, with three changed
function digests. The focused deletion suite passes 69 assertions, including
in-flight exports, unknown outcomes and previously attempted rows. Release 679
publishes signed CSF 1.2.82 and preserves that inventory.

Release 680 publishes signed CSF 1.2.83. Its generated SQL writes only the signed
plugin version and catalog pointer. It preserves the verified 679 object inventory
and binds it to the new ledger. Controller regression covers the complete suffix
and a retry with no remaining migrations.

Release 681 publishes signed CSF 1.2.84, including the ownership-confirmation retry
fix. The publication preserves the 680 schema inventory and changes no organization
installation. The controller verifies the complete four-migration suffix.

Release 682 changes only the two Sheet queue helpers to acquire the deletion fence
without waiting. A conflicting mutation rolls back with a retry response instead
of waiting while holding submission or binding rows. Both queue paths retain the
post-lock snapshot check. The focused database suite passes 339 assertions.

Release 683 changes only `csf_upsert_profile`. Staff can edit existing reviewed
homonyms while retaining the same normalized name. Creation and name changes
still check for collisions. Email checks also protect confirmed login addresses
on other verified profile accounts and reported application contact evidence. The clean
replay changes one function digest, with no added or removed objects.

Release 685 retains the 683 object identities. A clean replay changes only
`csf_delete_activity`, `csf_upsert_profile`, and the profile and application
relations that receive three contact lookup indexes. Activity removal retains
linked records under archived status. Profile contact checks keep their identity
rules while using indexed reported-contact lookups. Capture uses the same
`postgres` search path as the release controller. The Supabase admin default
includes `auth`, which changes rendered catalog expressions and is unsuitable
for this comparison.

Release 686 adds the signed CSF 1.2.85 publication without changing schema objects.
It reuses the reviewed 685 inventory with the exact 686 ledger binding.

Release 700 removes browser table and column privileges on Google OAuth
credentials and keeps only service-role CRUD. Its clean replay preserves all
1,350 object identities and changes exactly two fingerprints: the credential
relation and the explicit client-grant catalog. The full 455-file SQL suite
passed 11,374 assertions. The accepted catalog query returned one on that
replay, with local fixture helpers removed only inside a rolled-back transaction.
The previous 699 catalog remains accepted for its exact historical ledger.
Unknown future migrations and changed migration bytes still refuse release.

Release 701 adds the service-only personal-calendar disconnect preparation
function. The clean replay adds exactly one object and preserves all 1,350
schema 700 object fingerprints. The new function retains cleanup coordinates
without changing provider events, receipt phases or confirmations. It checks the
exact credential revision, locks source rows before reading their markers and
bounds both the scan and prepared metadata. The 700 catalog still requires its
original exact ledger. All historical migration bytes remain unchanged.
The fresh 456-file SQL suite passed 11,416 assertions at source `a6257a20`.
The exact accepted catalog query returned one after transactional local-helper
teardown; that transaction rolled back. Controller coverage passed 467 tests.

Release 702 makes the three project review fields service-owned. Browser roles
receive explicit access to the other 43 columns, and the legacy creator view
loses browser access. The clean replay retains all 1,351 object identities and
changes exactly the project relation, legacy view and client-grant catalog
fingerprints. Existing row policies, authenticated deletion and service CRUD
remain in place. Every prior migration file retains its original bytes.

The fresh 457-file SQL suite passed 11,501 assertions on runtime source
`09f6dc0a` with the test-only fixture correction integrated at `072dedf4`.
All 15 following database, seed, contract and scale gates passed. The exact
accepted catalog query returned one after transactional fixture-helper teardown;
the transaction rolled back. Controller coverage passed 471 tests. Historical
700 and 701 manifests remain accepted only for their exact ledgers. Hosted
Development comparison and browser acceptance are separate release checks.

The request-fence bootstrap has its own exact 688 ledger, ending at
`20260929051600`. It follows the unchanged 687 published migrations. Its clean
catalog has 1,299 objects: the new request hook is the only added object, and
all prior object digests remain unchanged. Historical 699–702 manifests still
refer to their original ledgers without this newly reviewed bootstrap.

The fixed-prefix bootstrap plan checks every filename and byte digest in the
first 688 migrations, plus the accepted 687 and 688 catalogs. It never applies
or approves later migrations. The owned replay executed the generated atomic
687-to-688 transaction, waited for an already admitted authenticator request,
and verified the exact installed catalog. Separate HTTP checks proved that
reads and writes stay available while the flag is off, activation refuses
writes with SQLSTATE `25006`, and releasing the gate restores writes. A
read-only retry barrier covers an already-applied migration after a lost
response. These local proofs do not authorize a hosted bootstrap.

The hook holds a shared advisory lock until each request transaction ends.
Operator flag changes acquire the exclusive lock in read-committed isolation.
Writable repeatable-read and serializable requests fail closed even when
maintenance is off because their snapshot can predate the lock wait. Read-only
RPCs can retain those isolation levels. The exact verifier also rejects
incompatible served-role or writable RPC defaults, changed hook bodies or
privileges, and conflicting configuration. The maintenance signal lives in
fixed authenticator role-catalog metadata; it is not a client-controlled GUC.

Release 708 combines the accepted bootstrap with the reviewed remediation
suffix. A fresh replay of `6af61c9e` produced 1,364 objects. Relative to the
historical 702 catalog, 13 objects were added, 43 changed and none were removed.
The additions are the request guard, eight image functions, two private image
tables and two organization authorization functions. The changes are the 39
reviewed business-conflict functions, the worker receipt reader and table, and
the profile and organization relations carrying the new indexes, triggers and
organization policies. All 687 published migration files remain unchanged.

The full 464-file SQL run completed 11,737 assertions with one stale test
expectation: an inactive administrator's update now returns zero rows through
RLS before reaching the trigger. The corrected 93-assertion file passed and
still proves that the issuer stays unchanged. The other full-suite assertions
passed. Database, seed, workflow and scale checks are recorded separately from
the candidate private-plugin runtime contract, which refuses unpublished
version metadata until signed release integration.

The 708 acceptance query also pins the exact enabled Auth image-reference and
Storage upload triggers, preserving the existing account-deletion and CSF
Storage checks. It requires Storage RLS, the fixed 21-row policy contract digest
and no difference between that contract and live policies. Ten actual local
rollback cases verified the accepted catalog and refusal of missing or disabled
hooks, changed RPC grants, weakened organization policy, disabled Storage RLS,
an extra browser policy, and coordinated live-policy and contract changes.
Historical 688 and 699–702 manifests retain their original acceptance branches.
No later publication ledger is accepted by this record.

The paper-attendance repair keeps four unpublished forward migrations:
`20261009010000_reviewed_attendance_intervals`,
`20261009010001_attendance_print_manifests`,
`20261009010002_corrected_certificate_delivery`, and
`20261009010003_atomic_guest_account_link`. They cover reviewed intervals,
print manifests, corrected-certificate delivery and atomic guest account linking.
The repaired drafts also change combine, review, commit and conflict behavior.
Appending them to the accepted 708 ledger produces a provisional 712-entry
union. That count records the proposed ordering, not a replay or release approval.
Other feature migrations will change the final combined count.

The published `final-schema-687.json` keeps its exact bytes and ledger identity.
The paper branch previously used that filename for a different, derived
683-plus-four attendance catalog. That file does not describe the published 687
schema and must not replace it. Its old ledger and the repaired forward ledger
both remain unaccepted. The attendance catalog tests verify this refusal through
the existing catalog APIs. Replay the final combined candidate, review its
account-deletion and other security boundaries, then capture and approve its own
exact catalog before Development cutover. Existing historical acceptance branches
and migration approvals remain unchanged.

Release 723 was captured from a clean owned local replay after 12,946 passing
pgTAP assertions across 499 files, including the 37 landing-mode assertions.
The authoritative seven local fixture functions were removed only inside the
rolled-back capture transaction. Compared with the preceding 721 inventory
used by catalog 722, exactly five objects are added and no fingerprints change
or disappear: two private landing-mode tables, their identity sequence, and
two service-only public RPCs. Migration `20261011100000` explains every addition.
The project-status cron, provider Auth/Storage fences, signed publication checks,
and paused speech/debate catalog wrappers remain required. Seventeen deliberate
permission, RLS, function, trigger and cron drifts fail the live catalog check,
with each mutation rolled back. Both ordinary and enabled display states pass.
The owned stack and temporary directory were removed after verification.
Hosted Development
comparison and acceptance remain separate gates before promotion.

Release 730 was captured from a fresh owned local replay at source
`e04544b34dfb8b84a29977f06eb7ed9d9d0ed0da` after all 730 migrations and
13,578 pgTAP assertions across 510 files passed. The seven unpublished repair
migrations add 46 functions and six private relations and change five functions
and six relations. All 1,439 preceding identities remain present; every addition
and change is explained by those migrations. Historical manifests retain their
exact bytes. The capture removed only the authoritative local fixture helpers
inside a rolled-back transaction.

The inventory excludes provider-owned Storage relations and ICU collations.
The additional workflow repair wrapper therefore requires the five exact,
enabled project-asset and immutable waiver-source Storage hooks and the
postgres-owned nondeterministic ICU `und` roster collation. Existing publication,
Auth/Storage, retention, paused Speech and Debate and project-status cron guards
remain required. Eleven deliberate live faults (disabled or missing Storage
hooks, changed hook definition, renamed or wrong-owner collation, widened RPC
execution and disabled private-run RLS) each return zero; every rolled-back
baseline returns one. The historical online migration allowlist remains unchanged;
this application/schema pair requires the guarded maintenance cutover. This
catalog proves the SQL contract only. Signed plugin publication, real local
workflow and browser acceptance, and hosted Development acceptance remain
separate release requirements.

Release 739 joins the reviewed 732 publication history with Development's
attendance, repeatable CSF claim, and certificate timezone migrations. A clean
owned replay passed all 739 migrations, 515 pgTAP files, and 13,712 assertions.
Its captured 1,493-object inventory adds only the private attendance-window
and certificate timezone functions. Eight fingerprints change: the two public
automatic attendance functions, the two CSF point functions and point-submission
relation, and the certificates relation and two certificate read models. No
identity is removed. The forward 739 migration gives an exact role name
precedence over a positional alias when both read as `role-0`; the regression
checks automatic and QR attendance. The exact ledger digest is
`ddbe6830413c102faa86397712a191537598203ba7e357c6034856f438afb0a4`.
A second clean replay returned one for the complete catalog after rolling back
local fixture-helper removal. Ten point-trigger and permission drifts returned
zero, with each probe rolled back. Hosted Development comparison, full CI, and
visual acceptance remain release gates.

The separate Production points-first 688 baseline is retained in
`final-schema-points-first-688.json`. It contains the first 687 migrations plus
`20261013071100`, with no request fence. It differs from the historical
fence-first `final-schema-688.json`; both exact ledgers remain separately checked.
This Production baseline permits multiple pending quantity and per-item activity claims while
retaining the fixed and legacy one-claim guard and the shift and assessment
one-unfinished-claim guard.
The begin function writes the locked activity-rule snapshot on the initial
insert, before the partial unique index evaluates the row. Both the begin and
award assertions reserve pending plus verified points under the activity lock,
including when staff changes the activity mode after a claim starts. The begin
function also blocks a cross-mode sibling when a fixed or unfinished-claim
guard would otherwise be hidden by the partial index. The clean
replay changes only those two function digests and the point-submissions relation
digest, which includes the revised index predicate. No objects are added or
removed; synthetic fixture helpers were excluded inside a rolled-back capture
transaction.
An activity without an explicit `pointCap` uses the published semester policy's
per-person activity cap; its `pointValue` limits one selection only. A focused
regression claims two points, then one more, before rejecting a further claim.

Release 740 appends `20261020031605_project_calendar_deletion_fence.sql`.
Its reviewed delta changes only the two calendar claim functions and the two
project deletion functions, and adds one service-only private boolean helper.
The 739 manifest and points-first rollout states retain their original bytes.
An owned PostgreSQL 18.6 function replay matched all four historical definition,
owner and ACL digests against the accepted 739 inventory before applying the
migration. The resulting five-object metadata delta produces 1,494 objects.
No records, grants on existing tables, Storage hooks or CSF objects change.
The local concurrent regression passed 29 assertions using a small assertion
shim. It is not full Supabase or pgTAP acceptance. The complete clean CI replay
must match the new catalog and pass the committed pgTAP test before deployment.
The 740 ledger digest is
`073e908b7c1a0a2df12cfd133abe41d26cbd4ef751e9a39fc4a43528490249f7`.
