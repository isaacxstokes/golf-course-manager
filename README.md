# Golf Course Manager

This is my final project for CS 3310 (Databases) and CS 3311 (Secure Client-Server Web Development).
It's a web app for a nine-hole golf course. You can manage memberships, players, courses and holes,
rounds, scorecards, hole scores and tournament brackets, and run three reports.

It uses PostgreSQL for the data, Node and Express for the server, and React for the pages.

A live copy is at https://golf-course-manager.onrender.com. It runs on a free plan, so the first
load can take about a minute while it wakes up.

## Running it

You need Node.js 20.12 or newer and PostgreSQL 14 or newer (or access to a PostgreSQL server).

1. Create an empty database:

   ```
   createdb golf
   ```

2. Install the packages:

   ```
   npm install
   ```

3. Copy `.env.example` to `.env`. Fill in the `PG...` lines (host, database, user, password) and set
   `SESSION_SECRET` to a random string of 32 or more characters. You can make one with:

   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

4. Create the tables, load the sample data and create the demo logins:

   ```
   npm run setup-db
   ```

   To wipe everything and start over, use `npm run setup-db -- --reset`. If you already have the golf
   data and only need the newer login and file tables, run `npm run migrate` instead. It leaves your
   data alone.

5. Start the server and open http://localhost:3000:

   ```
   npm start
   ```

The built front end is already in `public/`. If you change anything in `client/`, run `npm run build`
to rebuild it.

### Demo accounts

| Username | Password | What it can do |
|---|---|---|
| `admin` | `Admin#Golf2026` | everything, including deleting |
| `staff` | `Staff#Golf2026` | view, add and edit |
| `viewer` | `Viewer#Golf2026` | view records and run reports |

These are only for local use. If you put the app anywhere public, set `ADMIN_PASSWORD`,
`STAFF_PASSWORD` and `VIEWER_PASSWORD` in `.env` before running `setup-db`.

### Tests

```
npm run setup-db -- --reset
npm test
```

There are 24 tests. They log in as each role, try the attacks listed in `docs/SECURITY.md` (including
bad file uploads), run create, read, update and delete on all nine tables, and check the three reports
against numbers I worked out by hand.

## What the app does

- **Memberships:** add, edit and delete. Deleting one makes its players guests, after you confirm.
- **Players:** add, edit and delete. Pick a membership from a list, or leave it empty for a guest.
- **Courses & holes:** manage courses, and open **Holes** to manage each course's holes.
- **Rounds & scores:** add rounds, open **Scorecards** to add up to four players, then **Hole scores**
  to enter strokes and putts. **Files** lets you attach a scorecard photo or PDF (PNG, JPEG or PDF,
  up to 2 MB, five per round).
- **Tournaments:** add tournaments, and open **Bracket** to add matches, pick the round played, the
  winner, and which match the winner moves on to.
- **Reports:** Player Round History, Course Leaderboard and Tournament Standings.

You never type an ID. Every link between records is picked from a list of names and dates. When you
delete something, the app either tells you what else will change and asks first, or explains why it
can't be deleted (for example, "Can't delete the Red course; it has 6 rounds on record").

## Reports

Each report is one parameterized SQL query. The same queries are in `db/reports.sql` if you want to run
them by hand.

1. **Player Round History** joins 6 tables. Pick a player and see every round with strokes, putts and
   score to par.
2. **Course Leaderboard** joins 5 tables and uses `GROUP BY` and `HAVING`. Pick a course, a date range
   and a minimum number of rounds to see each player's average score.
3. **Tournament Standings** joins 8 tables and uses a recursive query for bracket order. Pick a
   tournament to see each match, the players' stroke totals, the winner and where the winner advances.

## Security

For CS 3311 I added login with hashed passwords (scrypt), roles, account lockout, rate limiting, CSRF
protection, input validation, security headers and a checked file upload. All queries are
parameterized. The full list, with how each piece works, is in `docs/SECURITY.md`.

## HTTPS and deployment

- Run `npm run cert`, then set `TLS_KEY_FILE` and `TLS_CERT_FILE` in `.env`, and the app serves
  https://localhost:3000.
- `render.yaml` deploys the app and a Postgres database to Render with HTTPS.
- More detail is in `docs/DEPLOYMENT.md`, and the Git and GitHub steps are in `docs/GIT.md`.

## Project layout

```
db/        schema.sql, populate.sql, reports.sql, auth.sql (logins), files.sql (attachments)
server/    index.js, security.js, validate.js, errors.js, db.js, routes/ (one file per entity,
           plus attachments.js for uploads)
client/    main.jsx (React app), styles.css, index.html
public/    the built web page the server sends
scripts/   setup-db.js, migrate.js, build.js, make-cert.sh
test/      api.test.js
docs/      SECURITY.md, REQUIREMENTS.md, DEPLOYMENT.md, GIT.md
```

`auth.sql` and `files.sql` add two extra tables, `AppUser` and `RoundAttachment`. They support the
security features and aren't part of the nine-table golf model.

## Settings (.env)

| Name | What it does |
|---|---|
| `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD` | database connection (or set `DATABASE_URL`) |
| `PORT` | web port (default 3000) |
| `SESSION_SECRET` | signs login sessions; 32+ characters; required when `NODE_ENV=production` |
| `NODE_ENV=production` | Secure cookies and HSTS; use it when served over HTTPS |
| `TLS_KEY_FILE`, `TLS_CERT_FILE` | serve HTTPS directly from this app |
| `TRUST_PROXY=1`, `PUBLIC_HOST` | for running behind a hosting proxy; redirects HTTP to HTTPS |
| `ADMIN_PASSWORD`, `STAFF_PASSWORD`, `VIEWER_PASSWORD` | passwords for the demo accounts that `setup-db` creates |

## Troubleshooting

- **"password authentication failed" or "database does not exist":** check the `PG...` values in `.env`.
- **"The golf tables already exist":** you already ran setup. Use `npm run setup-db -- --reset` to start over.
- **Blank page:** run `npm run build`, then reload.
- **"relation roundattachment does not exist"** (or the Files screen shows an error): run `npm run migrate`.
- **Locked out:** five wrong passwords lock an account for 15 minutes. `npm run setup-db -- --reset` also clears it.
