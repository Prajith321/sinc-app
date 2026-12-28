# SINC admin area: design

Status: waiting for the owner's approval. Nothing here is built yet.

"Decided" marks what the owner chose. "Proposed" marks a call made while writing this, which the owner can change.

## Why

SINC has no admin account. Reports are handled by typing commands on one computer (`scripts/moderation.mjs`), there is no record of who did what, and a second person cannot help. A team needs to run SINC day to day, each person within their own limits.

## Goals

- A private area at `web.sincommunity.in/admin`, usable on a computer and a phone (decided).
- Three roles, owner, moderator and support, with limits the database enforces (decided).
- Reports handled well within 24 hours, which the app stores expect.
- A suspension that takes effect at once.
- A log of every action that nobody can edit from the admin area.

## Not in this version

Verified badge requests, domain management, announcements, appeals, featured content, growth charts, photo and video scanning, a support inbox, feature switches, and an admin area in the phone app.

## It fails if

- a member can reach admin data or actions, even by calling the server directly;
- a team member can go past their limits, or act without a trace;
- the team can read private chats beyond the reported message;
- normal members notice a slower or broken app.

## Ways considered

| | Trade-off |
|---|---|
| **Inside the website (decided)** | Reuses login, design and server code. Shares releases with the public site |
| Separate admin website | Better isolation, but a second project to run and secure |
| Ready-made tool | Fastest basic screens, but an outside company gets powerful access to member data |

The rules live in the database, so a later move to a separate website stays possible.

## Roles (decided)

| Action | Owner | Moderator | Support |
|---|---|---|---|
| Dashboard; search and open member accounts | Yes | Yes | Yes |
| See a member's email address | Yes | No | Yes |
| Handle reports, remove content | Yes | Yes | Only pass on to a moderator |
| Warn a member | Yes | Yes | No |
| Suspend for up to 30 days, alone and at once; lift that suspension | Yes | Yes | No |
| Ban permanently, delete an account | Yes | Only ask the owner | No |
| Send a password reset or confirmation email | Yes | No | Yes |
| Change blocked words | Yes | Yes | No |
| Manage the team | Yes | No | No |
| Activity log | All | Own actions | Own actions |

Rules for everyone:

- Every removal, warning, suspension, ban and deletion needs a written reason.
- Moderators and support cannot act on team members. The owner removes someone's role first.
- The last owner cannot be removed or demoted, and cannot delete their own SINC account until there is another owner.
- Birth dates, phone numbers, addresses and exact locations are not shown in the admin area to anyone (proposed: hidden from the owner too, because no task here needs them).
- A moderator cannot set an end date more than 30 days away, and cannot lift a ban or a suspension set by an owner (proposed).

## Joining the team

1. The first owner is set once, by a command the project owner runs. It refuses if an owner already exists.
2. The owner adds a person by username and picks a role. That person needs a normal SINC account.
3. The new person opens `/admin`, scans a QR code with an authenticator app and enters the code. An unused invitation ends after 7 days (proposed).
4. From then on, `/admin` needs their usual login (password or Google) and a fresh code for each new login. The normal website and app do not ask for the code.

- **Removed from the team:** access ends at once, because the role is checked on every request.
- **Lost phone:** an owner resets that person's authenticator. SINC should have two owners. A single owner who loses their phone has to reset it in the Supabase dashboard.
- **Everyone else** who opens `/admin` gets the normal "page not found" page. The area is not linked anywhere and is hidden from search engines.

## Screens

Existing SINC design tokens and components, light and dark. A side menu on a computer and a bottom menu on a phone. A person sees only the sections their role can use.

**Dashboard:** reports waiting, reports older than 24 hours, reports waiting for the owner, new members this week, members seen this week, posts this week, active suspensions.

**Reports**

```
Reports    [Waiting 4] [For the owner 1] [Done]
----------------------------------------------------------
! 26 h  Post      Harassment   3 reports   @ravimenon
   5 h  Message   Spam         1 report    @leeladas
----------------------------------------------------------
Post by @ravimenon                     Earlier: 1 warning
"...the reported text and photo..."
Reported for: harassment (2), other (1)

[No violation]  [Remove]  [Warn]  [Suspend]  [Ask the owner]
Reason (needed)  [_______________________________]
```

- Reports about the same item are shown and closed together, oldest first.
- Remove can be combined with a warning or a suspension in one step.
- A reported private message is shown alone, without the rest of the chat. Opening it is logged.
- The screen does not show who filed a report (proposed; it protects reporters).
- "Ask the owner" moves a report to the owner's list with a note. From a member's account it creates a report about that member first, so there is one list and one way to handle it.
- Support uses "Pass to a moderator" on a member's account. It creates a report marked as coming from support, without the hourly limit members have.

**Members:** search by name or username, and by email for the owner and support. An account shows the public profile, join date, whether the email is confirmed, warnings, suspensions and reports, plus the actions the role allows.

**Blocked words:** list, add and remove. Uses the existing `moderation_blocked_terms` table.

**Team** (owner): people, roles, whether the authenticator is set up, add, change, remove, reset authenticator.

**Activity log:** who, what, about whom, when and why, with filters by person and action.

## What members notice

- **Warning or removed content:** a notice with the reason the next time they open SINC. They tap "I understand" to close it. It never says who reported them.
- **Suspension:** a full-page notice with the reason, the end date and contact@sincommunity.in. They can still read, report, block people, delete their own content, log out and delete their account. They cannot post, comment, react, follow, message, upload or change their public profile. It ends by itself.
- **Permanent ban:** as above without an end date, and logging in is blocked too.
- **Existing content** of a suspended or banned member stays visible until someone removes it or the owner deletes the account (proposed).
- **The published 1.1.0 phone app** enforces suspensions from day one, because the database does. It shows an error message instead of the new notice. The notice needs the next app build.
- The privacy page will say what the team can see and how long removed content is kept.

## How it works

### Database

New tables. Members and team have no direct access to any of them; everything goes through functions.

| Table | Holds |
|---|---|
| `team_members` | member, role, who added them, when, invitation end |
| `admin_log` | who, role at the time, action, about whom (id and username as text), reason, details, time. A trigger refuses edits and deletions. Entries survive account deletion |
| `member_suspensions` | member, start, end (empty for a ban), reason, set by, lifted by. At most one active per member |
| `member_notices` | member, kind (warning or removed content), reason, set by, read at |
| `removed_content` | a copy of the removed text and where its files were, deleted after 90 days (proposed) |

`content_reports` gets the status `escalated` ("for the owner") and a mark for reports passed on by support.

- **One guard.** Every admin function first calls one private function that checks: logged in, active team role, allowed role for this action, and a login confirmed with the authenticator (`aal` = `aal2`).
- **One transaction.** The action and its log entry are saved together or not at all.
- **Suspension check.** Suspensions with an end date live only in the database, so they start and end by themselves. One function, `is_suspended(member)`, is used by triggers on every table members write public or social content to, and by the storage upload rules. Triggers are used and not only access rules, because several messaging functions run with higher rights and skip access rules. The error text tells the member they are suspended and until when.
- **Admin-only profile fields.** Members can no longer write the verification fields on their profile. This is the first step of part 1 and can go live by itself.

### Server

A few actions need the secret key or the login service, so they go through Next.js route handlers under `/api/admin/`: block and unblock a login for a permanent ban, delete an account, send a reset or confirmation email, reset an authenticator, delete files of removed content, and open a reported private attachment.

- Each route checks the caller's token and asks the same database guard before doing anything.
- These actions cannot share a transaction with the log. The route logs "started" first, then "done" or "failed", so a half-finished action is visible and can be repeated.
- Files of removed posts are deleted, not only the post, because the photo folders are public.
- Emails go only to the address on the account. Support cannot change it.
- The secret key never reaches the browser.

### Website

Real Next.js pages under `src/app/admin/`, separate from the member app, so members do not download admin code. Data loading uses the existing React Query setup.

### What happens to the old commands

`scripts/moderation.mjs` keeps `list` and `show`. Its commands that change data are removed when part 2 is live, so nothing bypasses the log.

## Build order

Each part is tested, reviewed and put live separately, with the owner's OK for every live change. The database change goes live before the website code that needs it.

1. **Team and safety:** protect the admin-only profile fields, roles, authenticator login, activity log, Team and Log screens.
2. **Reports:** Reports and Blocked words screens, removal, warnings, suspensions, bans, member notices on the website and in the app.
3. **Members:** search, account page, support tools, deletion by the owner, dashboard.

## How it is tested

- Database tests try every admin function as the owner, a moderator, support, an ordinary member, a logged-out visitor and a team member without the authenticator step. Each refusal is checked, not only each success.
- Tests that a suspended member is refused in every place members can write, including messaging functions and uploads, and is free again after the end date.
- Tests that log entries cannot be changed or deleted, and that the last owner cannot be removed.
- The screens in a real browser at phone and computer width, with keyboard only and in both themes.
- The suspension notice on the Android emulator.
- The existing test suites, to show members' features still work.

## Needed from the owner

- Which SINC account becomes the first owner, and ideally a second one.
- An authenticator app on each team member's phone.
- An OK before each live change.
- To check before part 2: that the live website has the Supabase secret key set, and that authenticator login is on in the live Supabase project.

## Left to the builder

Exact function names, page sizes, wording of buttons and errors in SINC's existing tone, indexes, and which existing components to reuse.
