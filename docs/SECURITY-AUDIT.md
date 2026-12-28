# Security audit (December 2026)

**Scope:** the repository, a local Supabase stack built from `supabase/migrations`, the web
API routes, the socket gateway and the mobile app.

**Hosted project:** SINC now uses `kxwggglfcjkkvrlcgvya` (11 Dec 2026). It was built from these
migrations, and the "Verify production" queries below were run against it (all returned the
expected results; see `DATABASE.md` → Hosted project).

**Not in scope:** the earlier production project (`vctwzlsatqsuinmosnzo`). No credentials for it
were available, and nothing was run against it. Production may differ from the migrations
(for example, policies created by hand in the dashboard). Run the queries in "Verify
production" below before relying on this report for production.

Severity: **Critical** = data exposure across accounts · **High** = privacy bypass · **Medium** = defense in depth · **Low** = hygiene.

## Findings fixed in this work

| # | Severity | Finding | Fix | Verified |
|---|---|---|---|---|
| S1 | Critical | **Any user could join any conversation and read its messages.** `conversation_members` had two permissive INSERT policies: one checked only `auth.uid() IS NOT NULL`, and one called `is_member_of(auth.uid(), conversation_id)` with its arguments swapped, so it reduced to "you may insert yourself". | Migration `20261211000002`: atomic `get_or_create_direct_conversation()` RPC (auth, block and existence checks, advisory lock, reuse); the insecure INSERT policies are dropped. Web and mobile use the RPC. | Exploit reproduced locally, then blocked. Regression test `tests/db/rls_conversations.sql`. DM flow re-tested in the browser. |
| S2 | High | **Followers could see private profiles without being accepted.** INSERT did not constrain `status`, and either party could UPDATE, so a follower could insert or update their own request to `accepted`. | Migration `20261211000003`: insert only `pending`; only the profile owner may accept or reject; the follower may only reset to `pending`. | Exploit reproduced locally, then blocked. Regression test `tests/db/rls_follow_requests.sql`. |
| S3 | Medium | Socket gateway: any authenticated user could join any `conversation:<id>` room and watch typing events. The unused `notification:send` relay forwarded arbitrary payloads to any user. | Room join checks membership through PostgREST with the caller's token (RLS decides) and fails closed. Typing requires room membership. The relay is off by default and forwards only whitelisted, capped fields. | `tests/unit/test_socket_gateway_security.cjs`, 17/17, including a non-member join test. |
| S4 | High (hygiene) | Plaintext test-account passwords and a production publishable key were hardcoded in 40 test files. | Replaced with environment variables before the first commit; never committed. | Secret scan: 0 occurrences in tracked files. **Owner action: rotate those test-account passwords.** They existed in plaintext on disk. |
| S5 | Low | `.env.*` in `.gitignore` also hid `.env.example` templates; signing keys (`*.jks`, `*.p8`, `*.p12`, `*.mobileprovision`) were not ignored. | `.gitignore` updated. | Reviewed. |
| S6 | Low | Signup trigger stripped uppercase letters from usernames, and a username collision failed the whole sign-up. | Migration `20261211000001`. | Regression assertion in `rls_conversations.sql`. |
| S7 | Low | Presence reported unknown users as "online". | Defaults to offline; sync and leave handling corrected. | Browser check. |
| S8 | Store blocker | No in-app account deletion. | `delete-account` Edge Function (token-verified, requires typing DELETE, removes Storage files, then deletes the auth user; all rows cascade). Settings UI on web and mobile. | `tests/db/account_deletion.mjs` end-to-end; deleted via the web UI and checked in the DB. |
| S9 | Store blocker | No way to report content. | `content_reports` table: trigger validates visibility, ownership, self-report and rate limit; members insert and read their own only. Report UI for posts, comments, profiles and messages, plus Block, on web and mobile. See `MODERATION.md`. | `tests/db/rls_content_reports.sql`; report and block filed through the web UI. |
| S10 | Low | Test passwords (local-only) were committed in the seed and a test script and flagged by GitGuardian. | Seed and tests now set random passwords per run through the local admin API; nothing is stored in the repository. | Secret scan of tracked files. |

## Verified as sound

- **RLS on:** all 29 public tables (`pg_tables.rowsecurity`). No user-data table allows `anon`.
- **Writes:** posts, comments, likes, saves, shares, profile sections, updates, push
  subscriptions and blocks are bound to `auth.uid()`. Comments, likes, saves and shares also
  require `can_view_post()`. Notifications require `is_valid_notification_event()` and no block.
- **Private data:** `user_private_details` is owner-only.
- **Storage:** writes to `avatars`, `post-media` and `updates-media` are limited to the uploader's
  folder, with MIME and size limits set per bucket.
- **Secrets:** `SUPABASE_SECRET_KEY` is read only in `src/lib/serverAuth.ts` and
  `serverPushDispatcher.cjs`, imported only by the `/api/*-web-push` routes. No
  `NEXT_PUBLIC_*` secret exists, and built static chunks contain no service-role reference. Mobile uses only `EXPO_PUBLIC_SUPABASE_URL` and the publishable key.
- **Web-push API:** caller JWT verification, targeting rules, freshness, block and visibility
  checks, idempotency, and fail-closed behavior. 70/70 checks in `test_web_push_api_security.cjs`.
- **Mobile session:** stored only in Keychain / Keystore (SecureStore, `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`), chunked under the size limit. Google sign-in uses PKCE.

## Open findings (not fixed)

| # | Severity | Finding | Recommendation |
|---|---|---|---|
| O1 | Medium | All three storage buckets are **public**. Object URLs bypass the bucket SELECT policies, so media from a private profile can be fetched by anyone who has the URL (paths include user IDs). | Make `post-media` and `updates-media` private and serve signed URLs (`createSignedUrl`, short expiry). This needs client changes in the post and update media components. |
| O2 | Low | The live site sends HSTS, `X-Frame-Options: DENY`, `nosniff`, Referrer-Policy, Permissions-Policy and a Content-Security-Policy (`vercel.json`; checked 27 Dec 2026). The CSP still allows `'unsafe-inline'` and `'unsafe-eval'` scripts. | Move to nonces, then drop both. |
| O3 | Fixed | The socket gateway accepted every origin when `SOCKET_CORS_ORIGIN` was missing. | It now refuses to start in production without one (27 Dec 2026). |
| O4 | Low | Presence on the socket gateway and Supabase Realtime is broadcast to every signed-in user (who is online). | Accept as a product decision, or limit presence to accepted connections. |
| O5 | Low | Dead policies: five policies call `is_member_of` with swapped arguments and always evaluate to false. Several tables have duplicate equivalent policies (`*_all_own` and `*_owner_mod`). | Drop them in a cleanup migration after confirming production matches. They grant nothing today but make audits harder. |
| O6 | Low | No rate limiting on sign-up, posting or messaging beyond Supabase Auth defaults. | Configure Auth rate limits in the dashboard. Consider a Postgres function plus trigger for per-user post and message rate limits. |
| O7 | Low | `domain_messages` INSERT allows any signed-in user to post to any domain channel. | Intended for open communities. Revisit if channels become membership-based. |

## Verify production (read-only; run in the SQL editor)

```sql
-- 1. Every public table has RLS on (expect 0 rows)
select tablename from pg_tables where schemaname = 'public' and not rowsecurity;

-- 2. The S1 hole: expect the two insert policies to exist until migration 20261211000002 is applied
select policyname, cmd, with_check from pg_policies
where schemaname = 'public' and tablename in ('conversation_members', 'conversations') and cmd = 'INSERT';

-- 3. The S2 hole: follow_requests insert/update policies
select policyname, cmd, qual, with_check from pg_policies
where schemaname = 'public' and tablename = 'follow_requests' and cmd in ('INSERT', 'UPDATE');

-- 4. Rows that may already have been created through the holes (review; do not delete without a decision)
select cm.conversation_id, count(*) as members from public.conversation_members cm
group by 1 having count(*) > 2;
select id, follower_user_id, following_user_id, created_at, accepted_at from public.follow_requests
where status = 'accepted' and accepted_at is null;  -- accepted without passing through the owner update
```

Applying migrations `20261211000001` to `…000003` to production requires the owner's
approval. They drop and replace RLS policies (see `DEPLOYMENT-GUIDE.md` §1).


## Update: stories hardening (11 Dec 2026)

| ID | Finding | Severity | Fix | Status |
|---|---|---|---|---|
| S11 | `updates-media` bucket was public: story media stayed reachable by URL after expiry, for blocked members and for private profiles | High | Bucket private; storage SELECT policy `updates_media_select_visibility` allows the author, or a viewer of a live, visible story (`can_view_update_media`); clients use 1 h signed URLs | Fixed in migration 0008 (local verified: public URL → HTTP 400). Applied to the hosted project 11 Dec 2026 |
| S12 | The `updates_update_own` policy let owners set any `expires_at` (stories could live forever); inserts accepted any `expires_at` | Medium | Trigger `updates_enforce_lifetime`: server-side `created_at`/`expires_at`; immutable author, media and expiry on update; only trusted roles may end a story early | Fixed (rls_stories.sql) |
| S13 | A story could reference another member's media path | Low | Insert trigger requires `updates/<author>/` | Fixed |
| S14 | Stories could not be reported | Medium (store requirement) | `content_reports` target `update` with server-side owner/visibility resolution | Fixed |
| S15 | Expired stories were never deleted | Low (retention) | Hourly `purge_expired_updates()` via pg_cron; reported stories kept as evidence | Fixed. Orphaned media files remain unreadable in storage (Edge Function cleanup is a follow-up) |
| S16 | No explicit acceptance of community terms before posting | Store requirement | `profiles.community_terms_accepted_at`; required by the database for stories; one-time consent before the first post or story on web and mobile | Fixed |
| S17 | Realtime: two screens subscribing to the same channel name crashed the mobile app | Low (availability) | Unique channel per subscription | Fixed |

Not changed, noted: `updates` has two equivalent SELECT policies (`updates_select_followers`, `updates_select_visibility`). They are redundant but harmless (OR-ed, identical conditions). Left in place rather than dropping a policy without need.
| S18 | No filtering of objectionable text in public content | Store requirement | Migration 0009: server-side whole-word phrase filter (posts, comments, stories, channel messages); term list readable only by the service role | Fixed (text only; media not scanned) |
| S19 | Deleting a story on the web left its media file in storage | Low (privacy) | `deleteUpdate` removes the media file after the row | Fixed |
| S20 | Push code fell back to an invented contact (`notifications@sinc.network`) as the VAPID subject | Low | Subject must be configured (function secret: the site URL); no invented default | Fixed. The push function is deployed with VAPID secrets |
| S21 | `dotenv` was used by the socket gateway and the reset scripts without being declared (resolved only through another package) | Low (supply chain / reproducibility) | Declared in `package.json` | Fixed |

## Update: mobile 1.1.0 (27 Dec 2026)

Checked again: row-level security is on for every table, functions that run with owner rights have a fixed `search_path`, storage policies are limited to the owner's folder, no keys in tracked files, `npm audit` 0 for the website.

| ID | Finding | Severity | Fix | Status |
|---|---|---|---|---|
| S22 | Known vulnerabilities in website packages (`socket.io`, `ws`, `postcss-selector-parser`) | High (reported by npm) | Patched releases | Fixed |
| S23 | Debug logs printed member ids and search results in the browser console | Low (privacy) | Removed | Fixed |
| S24 | A search with a comma or bracket changed the database filter it was put into (still limited by row-level security) | Low | Those characters are stripped | Fixed |
| S25 | Android app asked for `SYSTEM_ALERT_WINDOW` and could be copied into cloud backups | Low | Permission blocked, `allowBackup: false` | Fixed |
| S26 | After logging out, data the last member had loaded stayed in memory for the next one on the same phone | Medium (privacy) | The cache is cleared on log out | Fixed |
| S27 | React Native has no Web Crypto, so the proof used for Google sign-in and emailed links came from a weak random source and was sent unhashed | Low (Google sign-in is still off) | `expo-crypto`; the proof is now random and hashed | Fixed |
| O8 | `is_blocked`, `is_member_of`, `can_view_post` and `can_view_user_content` accept any pair of ids, also without login. Someone who knows two member ids can ask if one blocked the other | Low | Migration that checks `auth.uid()` or removes the grant from `anon` | Open: needs a production migration |
| O9 | 3 moderate npm warnings in the mobile build tools (`minimatch` through `@expo/fingerprint`). Not part of the app | Low | Wait for the Expo release | Open |
| O10 | Preview APKs are signed with the public Android debug key, so anyone could build an app that installs over one | Medium | A private upload key before any public release | Open: owner |

## Update: admin area (28 Dec 2026, local only)

| ID | Finding | Severity | Fix | Status |
|---|---|---|---|---|
| S28 | Members could write the verification fields of their own profile, and so give themselves the verified badge | Medium | `20261228000001_protect_verification_fields.sql` | Fixed locally, not live |
| S29 | Channel messages announced by another browser were shown without being saved, so a name could be forged and the phrase filter avoided | Medium | Only saved messages are shown | Fixed locally, not live |

Checked for the admin area: every operation as eight kinds of visitor, through the website and at the database; forged, unsigned and key tokens; guessed files and paths; row-level security and grants on every new table; fixed `search_path` on every function with owner rights; no secret key in the built browser files. Results in [ADMIN-CONSOLE.md](ADMIN-CONSOLE.md).
