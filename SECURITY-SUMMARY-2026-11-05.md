# Splix Security Check: Short Report

**Date:** 5 November 2026
**Overall:** Good. Group data is safe and admin permissions hold. I found 15 problems and fixed them, and 6 bigger items are still to do.

**What I checked:** sign-up and login, who can see whose data, the admin panel, file uploads, the mobile app, the face scan service and the server setup. All tests ran on a safe local copy. No live data was touched.

---

## Problems found and fixed

| # | Problem | Risk | Fix |
|---|---|---|---|
| 1 | Someone could sign up with **your** email first. If you later joined with Google, they could still log in to your account with their password. | High | When Google confirms the email, that password is removed and old logins are ended. |
| 2 | The password-reset link also worked as a full login. | Medium | Only real logins work now. |
| 3 | Changing or resetting your password did **not** log out your other phones. | Medium | Now every other device is logged out. |
| 4 | Group invite codes could be guessed endlessly. | Medium | 20 wrong codes in 15 minutes, then wait. |
| 5 | Unlimited password guessing on one account. | Medium | 10 wrong passwords in 15 minutes, then wait. |
| 6 | An uploaded web page (HTML/SVG) could run as a live page. | Medium | These files now only download, safely. |
| 7 | One trick image could crash Face Scan again and again. | Medium | Very large images are rejected before opening. |
| 8 | Blocked users still received live chat. | Low | Their connection is cut straight away. |
| 9 | A task could show the email of someone outside the group. | Low | Only group members are allowed. |
| 10 | The same person could be added twice to an expense, and could then never settle it or leave the group. | Low | Not allowed any more. |
| 11 | The admin login token was visible to scripts in the browser. | Low | It's no longer sent to the browser. |
| 12 | Task links could open payment or phone apps. | Low | Only normal web links are allowed. |
| 13 | The admin panel printed debug info and kept old data after logout. | Low | Removed and cleared. |
| 14 | Reset codes could be shown on screen if the server was set up wrongly. | Low | Reset codes are never shown. |
| 15 | Old backend packages with known holes (1 critical). | Medium | Updated. The critical one is gone. |

---

## Still to do

| # | Problem | Risk | What's needed |
|---|---|---|---|
| 1 | The app is signed with a **public test key**, so anyone can make a fake "update" of Splix. | High | Create your own signing key. *(Being prepared in a separate session.)* |
| 2 | Anyone who knows a group's ID can probably **join its video call**. | High | Lock calls to group members in Stream. *(Being worked on.)* |
| 3 | Sign-up codes are **shown in the app** instead of emailed, so anyone can claim any email. | High | Verify your email domain in Resend. No code change needed. |
| 4 | The server can be reached around Cloudflare, and the admin panel is missing browser safety headers. | Medium | Nginx changes. *(Being prepared.)* |
| 5 | The app keeps the login in plain phone storage. | Medium | Move it to secure storage. *(Being prepared.)* |
| 6 | Some packages need bigger version upgrades. | Medium | Upgrade and re-test. |

---

## Testing

- **Automated tests:** 506 of 506 pass, including 19 new ones for these fixes.
- **Live checks:** 63 checks on a safe local copy. 9 failed before the fixes and none fail after.
- **Not tested:** the mobile and admin panel changes haven't been tried on a phone or in a browser yet.

## What works differently now

- 10 wrong passwords in 15 minutes pauses password login for that account. Google login and "Forgot password" still work.
- Changing your password logs you out on every other device, including the admin panel.
- Chat files that aren't photos, videos, audio or PDFs now download instead of opening in the browser.
- Nobody is logged out when this update is deployed.

**Status:** saved in the code (commit `15fabda`). Not yet live: it needs a backend deploy, a face-service rebuild and the next app build.

*Full technical details are in `SECURITY-AUDIT-2026-11-05.md`.*
