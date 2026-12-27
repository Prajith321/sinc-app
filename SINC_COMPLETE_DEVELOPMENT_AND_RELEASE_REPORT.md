# SINC: development and release report

28 December 2026. Branch `feat/mobile-auth-experience`, [pull request 18](https://github.com/sivakumarelango10-art/sinc-app/pull/18).

**Android preview 1.1.0 is published for testers**, with new sign-up, login and password reset screens. It is a GitHub pre-release, not a Google Play release. The website changes are in the pull request and are not live. Nothing was changed on the live database or its settings.

Google Play, Google sign-in, 6-digit codes and iPhone still need something from the owner: see section J.

## A. Project audit

| Part | What it is |
|---|---|
| Website | Next.js 16, React 19, in the root folder. Hosted on Vercel; `main` goes live by itself |
| Mobile app | Expo SDK 58, React Native 0.88, Expo Router, in `apps/mobile` |
| Shared code | Design values, validation and database types, in `packages/shared` |
| Backend | Supabase: database with row-level security, auth, storage, edge functions. Email through Resend |
| Checks | GitHub Actions: types, lint, tests and builds for both apps |

The structure is sound and was kept. No screens, providers or packages were replaced without a reason. Two packages were added to the app: `expo-web-browser` and `expo-crypto`, both for Google sign-in.

## B. Mobile UI and UX

New screens, in the order a new member sees them: welcome, email, name, birthday, username, password, terms, confirm email, profile photo, finish. Also new: login and password reset.

- One question and one main button per screen, with a progress bar and a back button.
- Dark and light, following the phone. Respects the phone's text size and "reduce motion" settings.
- Username is made from the name, checked in the database while typing, and three free ones are offered when it is taken.
- Terms are never ticked in advance.
- Errors say what is wrong and what to do.

The four Instagram screenshots mentioned in the request did not arrive, so the design follows the written description.

Changed on other screens: photo and username can be edited in Edit profile, the keyboard no longer covers fields on five screens, and a person icon is shown instead of "?" until a name is known.

## C. Functionality

Real problems found and fixed in the app:

| Problem | Now |
|---|---|
| The password reset link ended in an error on the website (also in version 1.0.0) | The link works |
| Opening the app without internet, more than an hour after last using it, hung on the logo for 40 seconds and then looked signed out | Opens at once, stays signed in and reloads when the connection returns |
| If the phone closed the app while it was renewing the login, the member was signed out | The old login is kept until the new one is fully saved |
| No way to delete your own post or comment | Added |
| No way to follow anyone, or answer a follow request | Added, with the same rules as the website |
| Logging out failed without a connection | Works offline |
| The website's member search could not find usernames with `_` | Fixed |

Not in the app on purpose: Google sign-in and 6-digit codes are built and tested, but switched off, because the live project does not accept them yet (section J). There is no button for them, so nothing looks broken.

No database change was made.

## D. Security

Full list with severities: [docs/SECURITY-AUDIT.md](docs/SECURITY-AUDIT.md).

Fixed: vulnerable website packages (`npm audit` 5 to 0), member ids in the browser console, search text that could change a database filter, two Android permissions and backups, data left in memory after logging out, a chat gateway that accepted any website if its setting was missing, and a weak proof in Google sign-in.

Checked and sound: row-level security on every table, fixed search paths, storage limited to the owner's folder, no keys in tracked files, sessions in the phone's secure storage, security headers on the live site.

Still open, none critical:

- Block and membership checks can be asked about any two member ids. Fixing it needs a database migration on the live project.
- Preview apps are signed with the public Android debug key. A private key is needed before any public release.
- 3 moderate warnings in the mobile build tools, not in the app itself.

GitGuardian marks the pull request red. It found example passwords in `tests/unit/sign_up.test.mjs`. They are test values, not anyone's password; mark the finding as a test credential in GitGuardian.

## E. Code quality

- The mobile lint check had never run: the root settings skipped the whole folder. It now has its own settings and runs on GitHub. 21 errors were fixed or handled the same way as on the website; 14 warnings are left.
- Removed 16 debug logs, an unused function, and the two old sign-up files.
- The app opens without waiting for the profile to load over the network.

## F. Testing

Automated, on the final code:

| Check | Result |
|---|---|
| Website types, lint, unit tests, production build | Pass (lint: 0 errors, 848 warnings) |
| Mobile types, lint, unit tests | Pass (12 of 12 tests; lint: 0 errors, 14 warnings) |
| Database rules on a local copy | Pass (all four test files) |
| `npm audit` | Website 0. Mobile 3 moderate, build tools only |

One website test, the push rate limit, failed once while the Android build was using the whole computer. The limit is a 2.5 second window, so a slow computer can miss it. It passed 70 of 70 in both runs after that.

By hand on an Android 16 emulator, with screenshots checked: sign-up by link and by code, Google sign-in against a test server, login with wrong password and without a connection, password reset, session ended by the server, log out online and offline, posting, commenting, deleting, following, messages, search, settings and profile editing. Sizes: 360×640 with large text, a normal phone, and a tablet. Dark and light.

Not tested: iPhone (needs a Mac), a real Android phone, a live sign-up from start to finish, and TalkBack read aloud (labels were checked, not listened to).

## G. GitHub

- Branch `feat/mobile-auth-experience`, pushed and compared with GitHub: same commit on both sides.
- [Pull request 18](https://github.com/sivakumarelango10-art/sinc-app/pull/18) into `main`. Not merged, because merging puts the website changes live.
- Checks on the released commit `c7673ec`: web, mobile and Vercel pass. GitGuardian is red for the reason in section D.
- Every push was searched for keys, keystores, `.env` files and build files first: none found.
- [Pull request 17](https://github.com/sivakumarelango10-art/sinc-app/pull/17) belongs to someone else and was left alone.

## H. Android release

| | |
|---|---|
| Version | 1.1.0 (code 2). Before: 1.0.0 (code 1) |
| App ID | `com.example.sinc.dev`, unchanged |
| Published at | [android-preview-2](https://github.com/sivakumarelango10-art/sinc-app/releases/tag/android-preview-2), GitHub pre-release |
| APK | 81 MB, for arm64, armv7 and x86-64 |
| SHA-256 | `5e3bb1b63ea1cc99879d082a0a5acdb814598dad3a4764ddc3ca9e0ceea1035e`, the same on GitHub |
| AAB | Built (59 MB) at `apps/mobile/android/app/build/outputs/bundle/release/`. Not uploaded: Google Play would refuse the test key and this app ID |

Checked on the published file: signature valid and the same key as 1.0.0, not debuggable, live addresses inside and no local ones, no secret keys, installs over 1.0.0, starts without a crash. Against the live service, a wrong login was refused and a username was checked. No live account was created.

Fixed after this build, after the code review on the pull request, so not in the published app: `_` in member search, the photo step shown to existing members after a repeated sign-up, old profile photos left in storage, and an unfinished password reset by code.

## I. QR code

- [sinc-android-download-qr.png](docs/release/sinc-android-download-qr.png) and [sinc-android-download-qr.svg](docs/release/sinc-android-download-qr.svg)
- Opens the 1.1.0 release page above. It says "Android preview build for testing. Not on Google Play."
- Read by software from the PNG and the SVG code, also small, blurred and turned. The page and the download open without logging in. Not scanned with a phone camera.
- It always opens 1.1.0. A later version needs a new code.

## J. Remaining blockers

| What | Who | Why |
|---|---|---|
| Google Play | Owner | Needs a Play Console account, a permanent app ID (now `com.example.sinc.dev`), a private upload key, and the legal name and contact missing from the privacy and terms pages. New personal accounts must also run a closed test first |
| Google sign-in in the app | Owner's OK | Live Supabase must accept `sinc://**`. Then build with `EXPO_PUBLIC_GOOGLE_SIGN_IN=1` |
| 6-digit codes in the app | Owner's OK | The live emails must use the two templates in `supabase/templates`. Then build with `EXPO_PUBLIC_EMAIL_CODES=1` |
| iPhone | Owner | Needs a Mac or an Expo account, and an Apple Developer account. Not tested on iOS |
| Website changes | Owner's OK | They go live when the pull request is merged |
| Live sign-up email | Owner | A complete live sign-up, from email to first login, has not been tested end to end |

Steps for Google and codes: [docs/MOBILE-AUTH.md](docs/MOBILE-AUTH.md). Store steps: [docs/MOBILE-RELEASE-CHECKLIST.md](docs/MOBILE-RELEASE-CHECKLIST.md).
