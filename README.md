# Golf Course Manager

A web application for running a nine-hole golf course: memberships, players, courses and holes,
rounds, scorecards and hole-by-hole scores, tournament brackets, and three reports.
Built for CS 3310 (Databases) and CS 3311 (Secure Client-Server Web Development).

- **Database:** PostgreSQL (nine tables in `db/schema.sql`, sample data in `db/populate.sql`)
- **Server:** Node.js + Express, using the `pg` driver (every query is parameterized)
- **Browser:** React, bundled with esbuild
- **Security:** login with hashed passwords, role-based access, CSRF protection, rate limiting,
  lockout, input validation, security headers, secure file upload (details in `docs/SECURITY.md`)
- **Deployment:** HTTPS directly from the app or behind a hosting proxy; a Render blueprint and a
  GitHub Actions test workflow are included (`docs/DEPLOYMENT.md`, `docs/GIT.md`)

## Run it (from nothing)

You need **Node.js 20.12 or newer** (https://nodejs.org) and **PostgreSQL 14 or newer**
(https://www.postgresql.org/download/), or access to a PostgreSQL server such as the class server.

1. **Create an empty database** (skip if your class server already gave you one):

   ```
   createdb golf
   ```

   (or in pgAdmin: right-click Databases, Create, Database, name it `golf`.)

2. **Install the packages** (run inside this folder):

   ```
   npm install
   ```

3. **Tell the app how to reach the database.** Copy `.env.example` to `.env` and fill in the
   `PG...` lines (host, database, user, password) and a `SESSION_SECRET` of 32 or more characters.
   To make a secret:

   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

4. **Create the tables, load the sample data and create the demo logins:**

   ```
   npm run setup-db
   ```

   (To wipe everything and start over: `npm run setup-db -- --reset`.)

   Already have the golf data from an earlier version and just need the newest application tables
   (login accounts, file attachments)? Run `npm run migrate`. It adds them and does not touch your data.

5. **Build the web page** (the repository already includes a built copy; this rebuilds it):

   ```
   npm run build
   ```

6. **Start the server and open it:**

   ```
   npm start
   ```

   Then visit http://localhost:3000

### Demo accounts

| Username | Password | What it can do |
|---|---|---|
| `admin` | `Admin#Golf2026` | everything, including deleting records |
| `staff` | `Staff#Golf2026` | view, add and edit (no deleting) |
| `viewer` | `Viewer#Golf2026` | view records and run reports only |

Change these before putting the app anywhere public (set `ADMIN_PASSWORD`, `STAFF_PASSWORD`,
`VIEWER_PASSWORD` in `.env` before running `setup-db`).

### Run the automated tests

```
npm run setup-db -- --reset
npm test
```

The 24 tests log in as each role, try the attacks listed in `docs/SECURITY.md` (including hostile
file uploads and production-mode proxy behaviour), run create, read, update and delete on all nine
entities, and check the three reports against hand-verified numbers.

## Using the app

| Screen | What you can do |
|---|---|
| Memberships | add, edit, delete; deleting one turns its players into guests (after you confirm) |
| Players | add, edit, delete; choose a membership from a list (or none for a guest) |
| Courses & holes | add, edit, delete courses; open **Holes** to manage each course's holes |
| Rounds & scores | add, edit, delete rounds; open **Scorecards** to add up to four players, then **Hole scores** to enter strokes and putts for each hole; open **Files** to attach scorecard photos or PDFs (PNG, JPEG or PDF, up to 2 MB, five per round) |
| Tournaments | add, edit, delete tournaments; open **Bracket** to add matches, pick the round played, the winner, and which match the winner advances to |
| Reports | Player Round History, Course Leaderboard, Tournament Standings |

Nobody ever types an ID: every link between records is chosen from a list of names and dates.
Deleting a record either explains what else will change and asks first, or refuses with a plain
explanation (for example, "Can't delete the Red course; it has 6 rounds on record").

## Reports (each one is a single parameterized SQL query)

1. **Player Round History** (6 tables joined): pick a player; see every round with strokes, putts and score to par.
2. **Course Leaderboard** (5 tables, `GROUP BY` with `AVG`/`MIN`/`COUNT`, and `HAVING`): pick a course, a date range and a minimum number of rounds; see each player's average score.
3. **Tournament Standings** (8 tables, recursive query for bracket order): pick a tournament; see each match, players with stroke totals, the winner, and where the winner advances.

`db/reports.sql` holds the same queries for running by hand in pgAdmin.

## Project layout

```
db/        schema.sql, populate.sql, reports.sql, auth.sql (login accounts), files.sql (attachments)
server/    index.js (app), security.js, validate.js, errors.js, db.js, routes/ (one file per entity,
           plus attachments.js for file upload)
client/    main.jsx (React app), styles.css, index.html
public/    built web page served by the server
scripts/   setup-db.js, migrate.js, build.js, make-cert.sh
test/      api.test.js
docs/      SECURITY.md, REQUIREMENTS.md, DEPLOYMENT.md, GIT.md
render.yaml, .github/workflows/ci.yml   hosting blueprint and automated tests on GitHub
```

Note: `db/auth.sql` and `db/files.sql` add two extra tables, `AppUser` and `RoundAttachment`. They are
application plumbing for the security layer and are not part of the nine-entity golf model.

## Settings (.env)

| Name | Meaning |
|---|---|
| `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD` | database connection (or set `DATABASE_URL`) |
| `PORT` | web port (default 3000) |
| `SESSION_SECRET` | signs login sessions, 32+ characters (required when `NODE_ENV=production`) |
| `NODE_ENV=production` | Secure cookies and HSTS; use when served over HTTPS |
| `TLS_KEY_FILE`, `TLS_CERT_FILE` | serve HTTPS directly from this app (`npm run cert` makes a local pair) |
| `TRUST_PROXY=1`, `PUBLIC_HOST` | behind one hosting HTTPS proxy: trust its forwarding headers, redirect HTTP to HTTPS |
| `ADMIN_PASSWORD`, `STAFF_PASSWORD`, `VIEWER_PASSWORD` | passwords for the demo accounts created by `setup-db` |

## HTTPS and deployment

- `npm run cert`, then set `TLS_KEY_FILE` and `TLS_CERT_FILE` in `.env`: the app serves https://localhost:3000.
- `render.yaml` deploys the app and a Postgres database to Render with HTTPS.
- Step-by-step instructions: `docs/DEPLOYMENT.md`. Git and GitHub: `docs/GIT.md`.

## Troubleshooting

- **"password authentication failed" or "database does not exist"**: check the `PG...` values in `.env`.
- **"The golf tables already exist"**: you already ran setup; use `npm run setup-db -- --reset` to start over.
- **Page is blank**: run `npm run build`, then reload.
- **"relation roundattachment does not exist"** (or the Files screen shows an error): run `npm run migrate`.
- **Locked out**: five wrong passwords lock an account for 15 minutes; `npm run setup-db -- --reset` also clears it.
