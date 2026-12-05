# Git and GitHub: step by step

Everything here runs in Terminal, inside the project folder (the one that contains `package.json`).

## 0. One-time setup

```
git --version                       # if this fails, macOS offers to install the developer tools; accept
git config --global user.name  "Isaac Stokes"
git config --global user.email "the email you use on GitHub"
```

## 1. Check that no secret will be committed

The repository ignores `.env` (your database password and session secret), `node_modules/` and
`certs/` through `.gitignore`. Confirm before the first commit:

```
git init -b main
git status --short | head -30
```

You should **not** see `.env`, `node_modules` or `certs` in that list. If `.env` appears, stop and
check that `.gitignore` is in the folder.

## 2. Make the first commits (one per part of the project)

Small, named commits show how the project is built. Copy these in order. Each `git add` only stages
the files for that step.

```
git add db/schema.sql db/populate.sql db/reports.sql
git commit -m "Add PostgreSQL schema, sample data and report queries"

git add package.json .gitignore .env.example scripts/setup-db.js scripts/migrate.js \
        server/config.js server/db.js server/errors.js server/validate.js server/index.js \
        server/routes/helpers.js server/routes/memberships.js server/routes/players.js \
        server/routes/courses.js server/routes/rounds.js server/routes/tournaments.js \
        server/routes/lookups.js server/routes/reports.js
git commit -m "Add Express API with validation, guarded deletes and parameterized reports"

git add db/auth.sql server/security.js server/routes/auth.js
git commit -m "Add login: scrypt hashing, signed cookie session, roles, lockout, CSRF guard, headers"

git add db/files.sql server/routes/attachments.js
git commit -m "Add secure file upload for scorecard photos and PDFs"

git add client scripts/build.js public
git commit -m "Add React front end"

git add test docs README.md render.yaml scripts/make-cert.sh .github
git commit -m "Add tests, CI, deployment files and documentation"

git status --short                  # should print nothing
git log --oneline
```

If `git status` still lists files, add them with a message that says what they are
(`git add <file>` then `git commit -m "..."`).

Please do not change commit dates to look older. Real timestamps are what an instructor expects
to see; keep committing small changes as you finish the remaining work (demo script, fixes).

## 3. Put it on GitHub

1. On github.com click **New repository**. Name it `golf-course-manager`. Leave "Add a README",
   `.gitignore` and licence **unchecked** (the folder already has them). Choose **Private** unless
   your instructor wants it public; if private, add the instructor as a collaborator under
   **Settings → Collaborators** (ask in class what they want).
2. Copy the repository address GitHub shows, then:

```
git remote add origin https://github.com/<your-username>/golf-course-manager.git
git push -u origin main
```

GitHub does not accept your account password for this. The easiest sign-in is the GitHub CLI:

```
brew install gh        # if you use Homebrew
gh auth login          # choose GitHub.com, HTTPS, log in with the browser
```

then run the `git push` again.

3. Reload the repository page. You should see your files, the commit list, and, under **Actions**,
   a CI run that builds the app, creates a database, and runs the tests.

## 4. Show a normal workflow (branch, pull request, merge)

Use this for the remaining changes so the history shows teamwork-style practice:

```
git switch -c demo-script
# ...edit or add a file...
git add -A
git commit -m "Add demo script"
git push -u origin demo-script
gh pr create --fill          # opens a pull request; CI runs on it
gh pr merge --squash --delete-branch
git switch main && git pull
```

## 5. Mark the version you demo

```
git tag -a v1.0 -m "Final demo version"
git push origin v1.0
```

## 6. If a secret was committed by accident

Changing the file is not enough, because it stays in history. Change the leaked secret first (new
database password, new `SESSION_SECRET`), then ask for help removing it from history.
