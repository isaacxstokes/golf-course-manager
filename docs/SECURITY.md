# Security design (CS 3311)

This document lists each threat the application defends against, where the defence lives, and how
it is tested (`test/api.test.js`).

| Threat | Defence | Where | Test |
|---|---|---|---|
| Stolen or guessed passwords from a database leak | Passwords are never stored. Each is hashed with **scrypt** (memory-hard, random 16-byte salt per password, cost parameters stored with the hash so they can be raised later). Comparison is constant-time. | `server/security.js` `hashPassword`, `verifyPassword` | login tests |
| Weak passwords | Minimum 10 characters with upper case, lower case and a digit, enforced when accounts are created | `passwordProblem` | `setup-db` refuses weak demo passwords |
| Password guessing (brute force) | Per-address login rate limit (20 per 15 minutes), per-account **lockout** after 5 failures for 15 minutes, plus a global request rate limit | `routes/auth.js`, `rateLimit` | "account locks after 5 wrong passwords" |
| Telling which usernames exist | Wrong user and wrong password give the identical message; a dummy hash check makes both take the same time | `routes/auth.js`, `dummyVerify` | "same answer" test |
| Session theft by page scripts (XSS) | The session is a signed token in an **HttpOnly** cookie, so scripts cannot read it. React escapes all rendered text. A strict **Content-Security-Policy** (`script-src 'self'`, no inline scripts or styles) blocks injected code. | `setSession`, `securityHeaders` | header test |
| Forged or tampered session tokens | HS256 signature checked with a constant-time compare; tokens with `alg: none` or any other algorithm are rejected; tokens expire after 2 hours; the user is re-read from the database on every request so a deleted account or changed role takes effect immediately | `verifyToken`, `requireAuth` | "forged, tampered and unsigned tokens" |
| Cross-site request forgery (CSRF) | Cookie is `SameSite=Strict`; every change must carry a custom `X-Requested-With` header (a foreign site cannot send it without CORS permission, and the server sends no CORS headers); any `Origin` header must match this site | `csrfGuard` | "CSRF guard" test |
| Using a feature you are not allowed to use | **Role-based access control** on the server for every route: viewer (read, reports), staff (add, edit), admin (delete). The browser also hides buttons a role cannot use, but the server is what enforces it. | `requireRole`, each route file | "roles" test |
| SQL injection | **Every** query uses bound parameters (`$1`, `$2`, ...). No SQL is built by joining user text into a string. Ids from URLs must be plain positive integers. | all of `server/routes/` | "SQL injection text is stored as plain text" |
| Bad or malicious input | Server-side validation of every field (type, length, range, real calendar dates), and database CHECK constraints as a second layer. The client's checks are only for convenience. | `server/validate.js`, `db/schema.sql` | validation cases throughout |
| Information leaks in errors | Database and server errors are translated into plain messages; stack traces and SQL go only to the server log | `server/errors.js` | "errors never leak" |
| Clickjacking, MIME sniffing, referrer leaks | `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cross-Origin-*` policies, `X-Powered-By` removed | `securityHeaders` | header test |
| Cached private data | API responses carry `Cache-Control: no-store` | `noStore` | header test |
| Traffic sniffing | Optional **HTTPS** (`TLS_KEY_FILE`, `TLS_CERT_FILE`) or run behind an HTTPS proxy. With `NODE_ENV=production` the cookie uses the `__Host-` prefix and `Secure`, and HSTS is sent. | `config.js`, `security.js` | manual |
| Oversized requests | JSON bodies limited to 100 KB; uploads limited to 2 MB, counted as the bytes arrive | `server/index.js`, `routes/attachments.js` | "over 2 MB" |
| Malicious file upload (disguised programs or web pages, path tricks, oversized or repeated files) | Login and role (staff) checked **before** the body is read; body must be `application/octet-stream`, which a form on another site cannot send; the real type is decided from the file's first and last bytes (PNG, JPEG, PDF only), never from its name or the browser's claim; the stored name is rebuilt from safe characters with the extension of the real type and is never used as a path; bytes are stored in the database, so nothing is written to the server's disk; upload rate limit, 5 files per round, duplicate files refused | `routes/attachments.js`, `db/files.sql` | "files:" tests (4) |
| Uploaded file attacking other users when downloaded | Always served as a download (images may be shown inline, PDFs never), with `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox`, so the file cannot run as a page or script; the file is only reachable through its own round and requires a login | `routes/attachments.js` | "upload, list, download, and delete" test |
| Spoofed client address behind a proxy | With `TRUST_PROXY=1` only the last `X-Forwarded-For` entry (added by the trusted proxy) is used for rate limiting; forged earlier entries are ignored | `security.js` `clientIp` | "deployment:" test |
| Downgrade to plain HTTP | In production behind a proxy, any request arriving over HTTP is redirected (308) to HTTPS; HSTS tells browsers to stay on HTTPS | `server/index.js`, `securityHeaders` | "deployment:" test |
| Vulnerable dependencies | Only two runtime packages (`express`, `pg`); `npm audit` runs in GitHub Actions on every push | `.github/workflows/ci.yml` | CI |
| Secrets in source | Secrets come from `.env` (not committed); the server refuses to start in production without a `SESSION_SECRET` of 32+ characters | `config.js`, `.gitignore` | - |

## Known limits (honest list)

- Rate-limit counters live in memory, so they reset when the server restarts and are not shared
  between several server processes. A production deployment would use a shared store.
- Sessions are stateless tokens, so "log out" clears the cookie but cannot revoke a copy of a token
  that was already stolen before it expires (2 hours). Deleting the account or changing its role does
  take effect at once.
- The demo accounts have well-known passwords. Change them with `ADMIN_PASSWORD` etc. before any
  real use.
- There is no screen for managing accounts; they are created by `npm run setup-db`.
- Uploaded files are checked by their type markers, not scanned for viruses, and re-encoding images
  would be the next step for a high-risk site. The sandboxed, download-only delivery is what keeps a
  disguised file from running in a browser.
- Run `npm audit` on the installed packages before deploying; this project depends only on
  `express` and `pg` at runtime.
