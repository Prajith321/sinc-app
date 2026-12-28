# Moderation and account deletion

Both app stores require apps with user-generated content to offer reporting and blocking, to
act on reports promptly, and to let people delete their account inside the app. This
document describes what SINC provides and what the owner has to run.

## What members can do

| Action | Web | Mobile |
|---|---|---|
| Report a post | Post "…" menu → Report post | Post "…" button |
| Report a comment | "Report" under the comment | Long-press the comment |
| Report a profile | Flag button on the profile | "Report" on the profile |
| Report a direct or domain-channel message | "Report" on the message | Long-press the message |
| Block a member | Ban button on the profile, or after reporting | Profile "Block", the action menu, or after reporting |
| Delete account | Settings → Account & Security → Delete account | Settings → Danger zone → Delete account |

On mobile, every long-press action is also available to screen readers as the custom action "Report or block".

## How reports are stored

Reports go into `public.content_reports`; the rules live in migration `20261211000004`.

- **Validation:** a trigger sets the reporter and the `open` status, finds the content's owner
  (`target_user_id`), and refuses content the reporter cannot see, missing content and self-reports.
- **Limits:** one report per member per item, and at most 20 per member per hour.
- **Privacy:** members can read only their own reports. They cannot edit or delete them. The reported member is never told who reported them.
- **Account deletion:** if the reporter deletes their account, the report stays with `reporter_id = NULL`.

## Reviewing reports

The team works at `/admin` on the website: see [ADMIN-CONSOLE.md](ADMIN-CONSOLE.md). Every decision is in the activity log.
Until that area is live, use `node scripts/moderation.mjs list` and `show`, and the Supabase dashboard to act.

**Owner responsibilities:**
- Review the queue at least daily. Apple expects objectionable content to be removed within 24 hours.
- Publish a support contact. The privacy page has a placeholder for it.

## Account deletion

The `delete-account` Edge Function (`supabase/functions/delete-account`) runs on the caller's own token:

1. Verifies the token and requires the body `{ "confirm": "DELETE" }`.
2. Removes the caller's files from `avatars`, `post-media` and `updates-media`, listed through the
   service-role-only SQL function `storage_objects_for_user`.
3. Removes `message_status` rows; that table has no foreign key to the user.
4. Deletes the auth user. Every other user-owned row cascades.

**Deploy it:**

```bash
npx supabase functions deploy delete-account   # [owner approval]
```

Local test: `node tests/db/account_deletion.mjs` checks the refusals, full deletion, file cleanup,
report retention and that other members' data is untouched.

**Google Play** also asks for a public web link where people can request deletion. Use the
web app's sign-in page: deletion is in Settings once signed in. For people who cannot sign
in, the privacy policy names a contact address, which is still a placeholder.

## Moderation console and content filter (11 Dec 2026)

**From a terminal.** `node scripts/moderation.mjs` only reads, with the service role from `.env`: `list [--all]` and `show <id>`.
Its commands that changed data were removed, because they left no trace in the activity log.

**Filter** (migration `20261211000009_content_filter.sql`):
- A `BEFORE INSERT/UPDATE` trigger refuses posts, comments, stories and domain-channel messages that contain a blocked phrase. Matching is whole-word and case-insensitive. Members get the message "This contains language that is not allowed on SINC". Direct messages are private and not filtered, but they stay reportable.
- Phrases live in `public.moderation_blocked_terms`. Owners and moderators change them at `/admin/words`. The seed list (spam, scams, explicit terms) is deliberately short. Extend it with a curated list for your audience and languages.
- It is a text filter only. Images and videos are not scanned; add an image moderation service for media before launch at scale.
- Tests: `tests/db/content_filter.sql`, plus a production check with a throwaway account (blocked phrase refused; "pornography regulation" allowed; members cannot read the list).
