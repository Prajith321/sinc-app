# SINC admin console: build plan

Design: `docs/superpowers/specs/2026-12-28-admin-area-design.md`, with the additions from the owner's implementation brief of 28 December 2026. Branch: `feat/admin-console`. Nothing here is applied to production without the owner's OK.

## Decisions added to the design

- **Permissions are data.** `admin_private.permissions` lists every action, the roles that may do it, whether it needs a code from the last 5 minutes, and whether team accounts are protected from it. One function, `admin_private.denial(action, target)`, decides.
- **Two entry points to the guard.** `require()` raises and is used by reads. `refuse()` returns a reason and is used by changes, so a refused attempt by a team member is saved in the log instead of being rolled back with it.
- **The guard checks** token, session still in `auth.sessions`, `aal2`, a verified authenticator, active team row, role, recent code, protected target.
- **Work outside the database** (block a login, delete an account, delete files, send an email, reset an authenticator) is an `admin_operations` row, created by a guarded function in the caller's own login. One server route runs it by id, asks the guard again, and records done or failed. A failed one can be run again; a finished one cannot.
- **Internal reports** have `origin = 'support'` or `'moderator'` and no reporter, so no member appears to have filed them.
- **Decisions and escalation notes** live in `admin_log`, not on `content_reports`, because members can read their own reports.
- **Photos and files of removed content** are deleted at removal. The copy of the text is kept for 90 days.

## Parts

1. `20261228000001_protect_verification_fields.sql`: can go live alone.
2. `20261228000002_admin_team.sql`: team, permissions, guard, log, operations, invitations, first owner. `scripts/admin-bootstrap-owner.mjs`. `/admin` shell, authenticator set-up and check, Team, Activity log.
3. `20261228000003_admin_moderation.sql`: reports, removal, notices, suspensions, blocked words, scheduled clean-up. Screens, member notices on web and in the app.
4. `20261228000004_admin_members.sql`: member search and page, support emails, deletion, dashboard. Screens.
5. Audit, full regression, report, approval checklist.

## Checks for every part

- SQL tests in `tests/db/` as owner, moderator, support, member, logged out, revoked, expired invitation, and team member without a code.
- `npm run check`, `npm run test:db`; mobile typecheck, lint and tests when the app changes.
- Real login with a real authenticator code against the local login server, in a browser at phone, tablet and desktop width, light and dark, keyboard only.
