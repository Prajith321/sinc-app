# Admin area (`/admin`)

Where the SINC team handles reports, members and its own access. Built on branch `feat/admin-console`, 28 December 2026.
Design and reasons: [design](superpowers/specs/2026-12-28-admin-area-design.md).

**Status: implemented and tested on a local copy of SINC. The database updates, the `delete-account` function, the settings, the website and the first owner are live since 28 December 2026; the second owner and the app are not.** There is no staging project, so nothing was tested against staging.

## Who may do what

The database decides (`admin_private.permissions`), on every request. The screens only hide what would be refused.

| | Owner | Moderator | Support |
|---|---|---|---|
| Overview, find members, open a member | yes | yes | yes |
| See and search by email address | yes | no | yes |
| Send password reset or confirmation email | yes | no | yes |
| Pass a member to the moderators | | | yes |
| Handle reports, remove content, warn | yes | yes | no |
| Suspend | any length | up to 30 days | no |
| Lift a suspension | any | not one set by an owner | no |
| Suspend permanently, delete an account | yes, with a recent code | no | no |
| Verified badge: give, decline, remove (never their own) | yes | yes | no |
| Blocked words | yes | yes | no |
| Team: invite, change role, remove, reset authenticator | yes, with a recent code | no | no |
| Activity log | everyone's | their own | their own |

Nobody sees birth dates, phone numbers, addresses or locations. Reporters are never named. Team members cannot be acted against until an owner removes them from the team. The last owner cannot be removed, step down or delete their account.

## Architecture

```
Browser  /admin (own code, loaded only there)
   |  POST /api/admin/<call>, the person's own login token
Next.js route  src/admin/server.ts: checks token, input (Zod), size; no-store
   |  the same token: the database knows who is asking
Postgres  admin_*() functions -> admin_private.denial(): team, role, authenticator code
   |  change + log entry in one transaction; work outside the database becomes a row in admin_operations
Next.js route  runs that work with the secret key: files, logins, emails, account deletion
```

- The secret key is used only for work a permitted person already recorded, and only with what the database says about it. No caller id is ever taken from the request.
- If work outside the database fails, the decision stays saved, the log says "Failed", and the overview offers "Run again". Work that is done does not run twice.
- Someone outside the team gets the normal "page not found" screen and a 404 from every call. The HTML of `/admin` itself answers 200 for everyone, because the website keeps logins in the browser and the server cannot know who asks for a page. It contains nothing about the area.

### Authenticator (TOTP)

- Uses Supabase Auth's own second factor. SINC never stores or logs the secret or the codes.
- `/admin` needs a login confirmed with a code (`aal2`). Heavy actions need a code entered in the last 5 minutes. A login from before the authenticator was set up does not count.
- An invitation ends after 7 days. Removing someone ends their access at once, also for open pages.
- **Entering a code ends that person's other SINC logins.** That is how Supabase works; the set-up screen says so. A separate SINC account for team work avoids it.

### Suspensions

Kept in the database, so they start and end by themselves and bind the website, the app and direct requests alike. Triggers and restrictive policies stop: posts, comments, likes, saves, shares, stories, follows and accepting them, direct and channel messages, edits, reactions, group changes, live chat topics, public profile changes and every upload. Still allowed: reading, reporting, blocking, deleting own content, private settings, logging out, deleting the account. A permanent suspension also blocks the login.

## Inventory

**Migrations** (in this order; all applied to production on 28 December 2026)

| File | What it does |
|---|---|
| `20261228000001_protect_verification_fields.sql` | Members can no longer give themselves the verified badge |
| `20261228000002_admin_team.sql` | Team, permissions, activity log, operations, notices, suspensions (tables); first owner |
| `20261228000003_admin_moderation.sql` | Suspension checks on every write, reports, removals, blocked words, 90-day copy of removed text (daily purge) |
| `20261229000005_admin_statistics_and_verification.sql` | Overview figures over time (days start at midnight where the reader is), `admin_set_verified()`; not yet applied to the hosted project |
| `20261228000004_admin_members.sql` | Member search and page, support emails, overview figures; `pg_trgm` and search indexes |

They add tables, functions, triggers, policies and indexes, and change no member's data.

**Tables:** `team_members`, `admin_log`, `admin_operations`, `member_notices`, `member_suspensions`, `removed_content`, `admin_private.permissions`, `admin_private.rate_limits`. All have row-level security and no direct access for anyone using the website or app.

**Functions**

| For | Functions |
|---|---|
| Team, through the API | `admin_session`, `admin_confirm_authenticator`, `admin_team`, `admin_invite`, `admin_change_role`, `admin_remove_team_member`, `admin_reset_authenticator`, `admin_dashboard`, `admin_members`, `admin_member`, `admin_send_email`, `admin_reports`, `admin_report`, `admin_open_file`, `admin_decide_report`, `admin_act_on_member`, `admin_lift_suspension`, `admin_raise_report`, `admin_passed_reports`, `admin_words`, `admin_add_word`, `admin_remove_word`, `admin_activity`, `admin_open_operations`, `admin_claim_operation` |
| Server key only | `admin_bootstrap_owner`, `admin_has_owner`, `admin_operation_work`, `admin_finish_operation`, `admin_file_place`, `account_deletion_blocked`, `purge_removed_content` |
| Every member, about themselves | `my_suspension`, `my_notices`, `confirm_notice`, `not_suspended` |

**Endpoints:** `POST /api/admin/<call>` for the 26 calls in `src/admin/calls.ts`, and `POST /api/admin/file` for a reported private file. Only POST, only with a Bearer token, answers never cached.

**Screens:** Overview, Reports, Members, Blocked words, Team, Activity log. Members get a suspension page and notices on the website and in the app.

## Set up the first owner

The person needs a normal SINC account. The command works once; the database refuses if there is an owner. It asks before it writes and never prints the key.

```bash
npm run admin:bootstrap-owner -- --username <EXACT_SINC_USERNAME>            # the project in .env: LIVE
npm run admin:bootstrap-owner -- --username <EXACT_SINC_USERNAME> --local    # the local stack
```

They then open `/admin`, scan the QR code and enter the code. **Invite a second owner right after that.**

### If a phone is lost

- **Any team member:** an owner uses Team → Reset authenticator, after checking who is asking. They set up a new one within 7 days.
- **The only owner:** in the Supabase dashboard, Authentication → Users → the person → remove the authenticator factor. Then open `/admin` and set up a new one. This needs access to the Supabase project, which is why a second owner is better.

## What was tested

All on the local stack, 28 December 2026.

| Area | Test | Result |
|---|---|---|
| Permissions | `tests/e2e/admin-matrix.mjs`: every operation as owner, moderator, support, member, logged out, removed, expired invitation, and team login without a code; through the website and straight at the database | 10 of 10 |
| Team, login, log | `tests/e2e/admin-team.mjs` in a browser; `tests/db/admin_team.sql`; `tests/db/admin_mfa.mjs` (real codes) | 13 of 13; pass; pass |
| Overview figures, verified badge, scrolling at 360 to 1440 px | `tests/e2e/admin-overview.mjs`; `tests/db/admin_statistics.sql` | 10 of 10; pass |
| Reports, removal, files, notices | `tests/e2e/admin-reports.mjs`; `tests/db/admin_moderation.sql` | 14 of 14; pass |
| Suspensions on every write | `tests/db/admin_suspension.sql` | pass |
| Members, emails, retry, deletion | `tests/e2e/admin-members.mjs`; `tests/db/admin_members.sql` | 11 of 11; pass |
| Keyboard, long text, empty, slow, failing, reduced motion | `tests/e2e/admin-ui.mjs` | 6 of 6 |
| Existing database behaviour | the rest of `npm run test:db` | pass |
| Existing website checks | the parts of `npm run check`: tokens, types, lint, unit tests, production build (built with local settings) | pass, see note |
| Members' website on this branch | `tests/e2e/messaging.mjs`; `tests/e2e/auth-entry.mjs` | 43 of 43; pass |
| The website that is live now (`main`, `a848c3c`) with the new database | the same two suites | 43 of 43; pass |
| Phone app | types, 12 unit tests; suspension page and notice in its browser version | pass |
| Secrets | search of the built browser files for the secret key and server code; admin code not loaded by login, privacy or start page | none found |

The browser suites ran against the production build. Widths tried: 360, 375, 768 and 1280 px, light and dark.

**Note.** One push notification test (`Test 36`, rate limiting) failed once while five other checks ran at the same time and passed 70 of 70 both times alone. It depends on the clock; this branch does not touch that code.

**Speed**, with 50,000 members, 20,000 reports and 50,000 log entries: member search 3 to 11 ms (two-letter search 68 ms), newest members 12 ms, member page 10 ms, overview 25 ms, reports 6 to 21 ms, log 4 ms.

**Not tested:** staging (there is none); the live project; the notices on a real phone or emulator; Safari and Firefox; a screen reader; applying all migrations to an empty database in one go.

## Known limits

- The published phone app obeys suspensions at once, but shows the refusal as an error message. The suspension page and the notices need the next app release.
- A file of a removed post can stay in a browser or CDN cache for a while, because post photos are in a public folder.
- At most 30 refused attempts per person per hour are written to the log, so that nobody can fill it.
- Images and videos are not checked automatically.

## Going live

Each step changes the live service and needs the owner's yes.

1. **Backup.** Done on 28 December 2026, as a file on the owner's computer. The Supabase project itself keeps no backups.
2. **Database.** Done on 28 December 2026. `npx supabase db push --db-url "$DIRECT_URL" --dry-run` must list exactly the four files above. Then the same without `--dry-run`. The website that is live now keeps working with them (tested, see above).
3. **Supabase settings.** Authenticator codes: on, checked on 28 December 2026. Authentication → Multi-factor: TOTP on for enrolling and verifying. URL configuration: the real website address in the list of redirect addresses.
4. **Vercel.** `SUPABASE_SECRET_KEY` in Production, server only. Set by the owner on 28 December 2026; that its value works is not checked yet. Without it, team decisions are saved, but permanent login blocks, account deletion, file deletion, private attachments, authenticator resets and support emails do not finish.
5. **Edge Function.** Done on 28 December 2026 (version 3). `npx supabase functions deploy delete-account`, after step 2. It then refuses to delete the last owner.
6. **Website.** Merged into `main` on 28 December 2026. A merge publishes at once.
7. **First owner:** done on 28 December 2026. Then a second one. See above.
8. **Check.** `/admin` as a member (not found), as the owner (code), one warning to a test account, and the log.
9. **App.** Release the next version so members see the notices.

**Going back.** Promote the previous Vercel deployment; the database changes can stay, because the old website does not use them. Suspensions keep applying; lift them first if that is not wanted.
