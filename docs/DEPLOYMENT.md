# Deploying the app securely

There are two ways to run it with HTTPS. Both are ready; pick one for the demo, or do both and keep
the other as a backup.

| | A. On your Mac with HTTPS | B. Hosted on Render |
|---|---|---|
| Needs the internet during the demo | No | Yes |
| Public link to show | No | Yes (`https://<name>.onrender.com`) |
| Browser warning | Yes (self-signed certificate) unless you use mkcert | No (real certificate) |
| Setup time | 5 minutes | 20 to 30 minutes |
| Risk on demo day | Low | Free service sleeps when idle; open it a few minutes before |

---

## A. Run it on your Mac with HTTPS

```
npm run migrate            # once, only if your database was created before the Files feature
npm run cert               # makes certs/key.pem and certs/cert.pem (valid 30 days)
```

Add these lines to `.env`:

```
TLS_KEY_FILE=certs/key.pem
TLS_CERT_FILE=certs/cert.pem
```

Then `npm start` and open **https://localhost:3000**. Safari warns that the certificate is not
trusted (it is self-signed). Click **Show Details → visit this website** and accept.

With the TLS lines set, the app automatically uses the `__Host-` Secure cookie and sends HSTS, so
this is the same security configuration as a real deployment.

**Warning-free alternative (mkcert):**

```
brew install mkcert
mkcert -install
mkcert -key-file certs/key.pem -cert-file certs/cert.pem localhost 127.0.0.1
```

**Heads-up about HSTS:** when the app serves HTTPS it sends the HSTS header, and a browser that has
seen it may start upgrading `http://localhost:3000` to `https://` too. If a plain-HTTP run (for
example, for CS 3310 screenshots) suddenly redirects or fails to load, open
**http://127.0.0.1:3000** instead: browsers never apply HSTS to an IP address.

---

## B. Host it on Render (free)

Render runs the Node app and a Postgres database, adds HTTPS automatically, and redeploys when you
push to GitHub. The file `render.yaml` in this repository describes everything.

1. Push the project to GitHub first (`docs/GIT.md`). Make sure `render.yaml` is in the repository.
2. Sign up at https://render.com with your GitHub account.
3. Click **New → Blueprint**, pick the `golf-course-manager` repository, and continue.
4. Render shows the service and the database from `render.yaml` and asks you for three values:
   `ADMIN_PASSWORD`, `STAFF_PASSWORD` and `VIEWER_PASSWORD`. Choose **strong, different** passwords
   (at least 10 characters with upper case, lower case and a digit). The site will be public, so do
   not reuse the demo passwords from the README. Write them down for the demo.
5. Click **Apply**. The first deploy takes a few minutes. Watch **Logs**: you should see
   "Creating tables", "Loading sample data", then "Golf Course Manager running".
6. Open the `https://...onrender.com` address shown at the top of the service page and log in.

What the settings do (all in `render.yaml`):

| Setting | Why |
|---|---|
| `NODE_ENV=production` | Secure `__Host-` cookie, HSTS, and the server refuses to start without a strong secret |
| `TRUST_PROXY=1` | The app sits behind Render's HTTPS proxy: it trusts the proxy's forwarding headers, redirects any plain-HTTP request to HTTPS, and rate-limits by the real client address |
| `SESSION_SECRET` (generated) | Render creates a random value; it is never in the repository |
| `DATABASE_URL` | Render fills in the database address; no password is stored in the code |
| `healthCheckPath=/healthz` | Lets Render restart the app if it stops answering |
| start command with `--if-missing` | Creates the tables and sample data on the first start only; later restarts never touch your data |

**Things to know about the free plan** (from Render's documentation):

- A free web service **spins down after 15 minutes without traffic**, and the next request waits up
  to about a minute. Open the site a few minutes before you present, and click around once.
- A free Render Postgres database **expires 30 days after it is created**. That is fine for the
  semester demo; do not rely on it afterwards.
- A free web service has an **ephemeral file system**. This app is not affected: uploaded files
  are stored in the database, not on disk.

**Redeploying:** push to `main` and Render rebuilds. To reset the hosted sample data, open the
database's **Info** page, copy the external connection string, and run
`DATABASE_URL="<that string>" npm run setup-db -- --reset` from your computer (this erases the
hosted data).

---

## Production checklist

Done in the code:

- [x] Passwords hashed with scrypt; accounts lock after repeated failures; login is rate limited
- [x] HttpOnly, SameSite=Strict, `__Host-`/Secure session cookie in production
- [x] HTTPS (direct TLS, or a trusted proxy with HTTP to HTTPS redirect) and HSTS
- [x] CSRF guard, strict Content-Security-Policy, security headers, `no-store` on API responses
- [x] Parameterized SQL everywhere, server-side validation, no stack traces to the browser
- [x] File uploads checked by content, size-limited, stored in the database, served as safe downloads
- [x] Secrets only in environment variables; the server refuses to start in production without one
- [x] `/healthz` endpoint; automated tests run in GitHub Actions on every push

For you to do before it is public:

- [ ] Choose strong, unique `ADMIN_PASSWORD`, `STAFF_PASSWORD`, `VIEWER_PASSWORD`
- [ ] Never commit `.env` (check `git status` before every commit)
- [ ] Run `npm audit --omit=dev` and note the result
- [ ] Take a database backup before big changes: `pg_dump "$DATABASE_URL" > backup.sql`

Known limits are listed in `docs/SECURITY.md`.
