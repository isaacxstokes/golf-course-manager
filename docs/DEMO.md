# Live demo runbook (CS 3311, Tue Dec 8)

Plan for about 5 minutes. Accounts: admin, staff, viewer (passwords are the ones in your `.env`, or the defaults printed by `npm run setup-db`).

## Before class (10 minutes early)
1. `npm run migrate` then `npm start` (or `https://localhost:3000` after `npm run cert`; open `http://127.0.0.1:3000` if HSTS gets in the way).
2. If hosted on Render, open the site once to wake it up (free tier sleeps after 15 minutes).
3. Have the slides open in Present mode and a terminal ready for the curl step.
4. Have a real PNG and a text file renamed `evil.png` on your desktop.

## Steps
1. **Roles.** Log in as viewer (no edit buttons), then staff (can edit, no delete), then admin (can delete). viewer/Viewer#Golf2026 ~ staff/Staff#Golf2026 ~ admin/Admin#Golf2026

2. **Lockout.** Log out, enter a wrong password 5 times for `viewer`. Show the lockout message. Wait to log in again as admin (different account).

3. **Injection and XSS.** In a player name field enter `<script>alert(1)</script>`; in login enter `' OR '1'='1`. Show both appear as plain text or are refused.

4. **CSRF.** In the terminal: `curl -i -X POST http://localhost:3000/api/players -H "Content-Type: application/json" -d "{}"`. Expect 401 or 403 (no session, no CSRF header).

5. **File upload.** Rounds, Files, upload the PNG (works, thumbnail shows). Upload `evil.png` (refused: not a real PNG). Upload the same PNG again (duplicate refused).

6. **Delete protocol.** As admin delete a tournament with a match. Show the warning that lists what goes with it, then cancel or confirm.

## If something breaks
- Locked out of admin: `npm run setup-db -- --reset` restores the demo accounts (this resets data).
- Server will not start: check `.env` has `DATABASE_URL` and `SESSION_SECRET`, and Postgres is running.
- Say the tests cover each step: `npm test` (24 tests).

## Screenshots worth taking tonight (for backup)
Lockout message, the refused fake PNG, the delete warning, `npm test` output, and the HTTPS padlock. If the live demo fails, show these.

Rehearsed Dec 5: all six steps worked locally; 24/24 tests pass; CI green.
