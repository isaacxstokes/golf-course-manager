# Requirements checklist

## CS 3310: Working Application

| Requirement | Where it is met |
|---|---|
| Create, retrieve, update, delete for all 9 entities | Memberships, Players, Courses, Holes (inside a course), Rounds, Scorecards (inside a round), Hole scores (grid inside a scorecard), Tournaments, Tournament matches (inside a tournament) |
| No one ever types an ID | Every relationship is a drop-down of names, dates or labels (`/api/lookups`); hole numbers are chosen from the free numbers |
| Deletes cascade deliberately or refuse in plain words | Server returns either `blocked` (refused with a sentence) or `needsConfirm` with a list of what else changes; the browser shows both. Rules are in the `guardedDelete` calls in `server/routes/`. |
| Three reports, each joining 3 or more tables | `server/routes/reports.js` (6, 5 and 8 tables) |
| Parameterized | Player / course + dates + minimum rounds / tournament, chosen on screen |
| Names and labels, not keys | Report columns are player names, course names, dates, match labels |
| At least one GROUP BY with an aggregate, and one with HAVING | Course Leaderboard (`COUNT`, `AVG`, `MIN`, `HAVING COUNT(*) >= n`); Round History (`SUM`, `COUNT`) |
| Computed in SQL | All totals, averages and filters happen in the query |
| Free-form interface | React web application |

Hand in: `db/schema.sql`, `db/populate.sql`, the source, `README.md`, the final ER diagram and
relational schema, a screenshot of create / retrieve / update / delete for each of the nine entities,
and a screenshot of each of the three reports.

## CS 3311: Secure Client-Server Web Development

The rubric for the final project was not posted on Canvas when this was written, so this table follows
the course learning outcomes in the syllabus. Add any extra rubric line here once it is known.

| Outcome | Where it is met |
|---|---|
| Client-server application with AJAX / REST | React client calling a JSON REST API (`/api/...`) with `fetch`; Express server in `server/` |
| Authentication, password hashing, sessions | scrypt hashing with per-password salt, signed HttpOnly cookie session, lockout, rate limit (`server/security.js`, `routes/auth.js`) |
| Authorization | Role-based access (viewer, staff, admin) enforced on the server for every route |
| Preventing SQL injection | Parameterized queries only; integer ids validated; tested with injection text |
| Preventing XSS | React escapes output; strict Content-Security-Policy; HttpOnly cookie; uploaded files are sandboxed downloads |
| Preventing CSRF | SameSite=Strict cookie, required custom header, Origin check, raw-bytes-only uploads |
| Secure file handling | Round attachments: content-based type check, size limit, safe names, stored in the database, safe download headers (`routes/attachments.js`) |
| Input validation and safe errors | `server/validate.js` plus database constraints; errors never show SQL or stack traces |
| Git and GitHub | `docs/GIT.md` (commits, remote, pull request workflow, tag), GitHub Actions CI in `.github/workflows/ci.yml` |
| Deploying a secure capstone | HTTPS directly from the app or behind a proxy; Render blueprint `render.yaml`; `docs/DEPLOYMENT.md` |
| Testing | 24 automated tests (`npm test`), including attack cases |
| Presentation | Slides (Claude artifact) and docs/DEMO.md runbook |

Technology note: the CS 3311 proposal named MySQL. The shared project uses **PostgreSQL** because
CS 3310 requires it. The course's security concepts are the same, and every query is parameterized.
Mention this in the presentation.
