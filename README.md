# Vault — secure file storage

A file storage service where people upload files, keep them private by default,
and share individual files through a link they can revoke.

Built for the Full Stack Engineer assignment. Files of at least 100 MB are a
requirement, and the way that requirement is met shapes most of the design:
**uploaded bytes never pass through the API process.**

---

## Run it

Requires Docker and Node 20+. Nothing else — no AWS account, no cloud
credentials.

```bash
pnpm install          # or: npm install -g pnpm && pnpm install
cp apps/api/.env.example  apps/api/.env
cp apps/web/.env.example  apps/web/.env.local
pnpm infra:up         # Postgres + MinIO (S3-compatible), bucket created private
pnpm db:migrate       # apply migrations
pnpm dev              # API on :4000, web on :3000
```

Open <http://localhost:3000> and create an account.

<details>
<summary>Port 5432 or 9000 already in use?</summary>

`docker compose` reads a `.env` at the repository root:

```bash
cp .env.example .env       # then edit POSTGRES_PORT / MINIO_PORT
```

Change the matching values in `apps/api/.env` (`DATABASE_URL`, `S3_ENDPOINT`,
`S3_PUBLIC_ENDPOINT`) to the same ports.

</details>

Optional:

```bash
pnpm --filter @sfs/api db:seed   # demo@example.com / demo-password-123
pnpm test                        # 275 tests (244 API, 31 web)
pnpm build                       # production build of both apps
```

| Service                     | URL                                                                       |
| --------------------------- | ------------------------------------------------------------------------- |
| Web app                     | <http://localhost:3000>                                                   |
| API                         | <http://localhost:4000>                                                   |
| API reference (OpenAPI 3.1) | <http://localhost:4000/api/v1/docs>                                       |
| Readiness probe             | <http://localhost:4000/readyz>                                            |
| MinIO console               | <http://localhost:9001> (`sfs_minio_access_key` / `sfs_minio_secret_key`) |

---

## Architecture

```
secure-file-storage/
├── apps/api            Express 5 · TypeScript · Prisma · Zod
├── apps/web            Next.js 15 (App Router) · React 19 · Tailwind 4
├── packages/contracts  Zod schemas + API types, shared by both apps
└── docker-compose.yml  Postgres 18 + MinIO
```

`apps/api` is layered, and the layers are enforced rather than aspirational:

```
routes → controller → service → repository → Prisma
```

- **Controllers** touch HTTP only. They never contain a rule.
- **Services** own every business rule and every authorisation decision.
- **Repositories** own every query, and take `ownerId` as a required argument.

### The upload flow

```
┌─────────┐  1. POST /files/uploads         ┌─────────┐
│ Browser │ ──────────────────────────────▶ │   API   │  quota check
│         │ ◀────────────────────────────── │         │  row → PENDING
│         │     presigned POST ticket        └────┬────┘
│         │                                       │
│         │  2. POST the bytes              ┌─────▼─────┐
│         │ ═══════════════════════════════▶│  Storage  │  policy enforces
│         │     XHR upload progress          └───────────┘  size + type
│         │
│         │  3. POST /files/{id}/complete   ┌─────────┐
│         │ ──────────────────────────────▶ │   API   │  HEAD + magic bytes
│         │ ◀────────────────────────────── │         │  row → READY
└─────────┘     the published file           └─────────┘
```

Measured on this machine, uploading a real 150 MB file:

|                                      |                   |
| ------------------------------------ | ----------------- |
| Transfer time (browser → storage)    | 0.70 s            |
| Time the API spent on step 3         | 55 ms             |
| API process memory, before and after | 165 MB, unchanged |

The API never sees the bytes. It issues permission, then inspects the result.

---

## Design decisions

Each of these was a real fork in the road, so the reasoning is recorded here and
again at the place in the code where it applies.

### Presigned POST, not presigned PUT

A POST policy carries conditions the storage service enforces itself. The one
that matters is `content-length-range`: an oversized upload is rejected by
storage **during** the transfer, before any of it is stored.

A presigned PUT has no equivalent — a client could send any number of bytes and
the API would only discover the problem afterwards, with the data already
written. The policy is signed for exactly the size that was reserved, so the
bytes storage will accept are exactly the bytes charged against the quota.

### Content type is decided by reading the bytes

The declared type arrives in a JSON body and in an HTTP header. Neither is
evidence. On `complete`, the API reads the first 4 KB back from storage and
checks its signature. A mismatch fails the upload and deletes the object, so a
rejected payload never sits in the bucket.

Types with no signature at all — `text/plain`, `text/csv`, JSON — are verified
differently, by confirming the bytes contain no NUL. It is a weak check by
design, and it is the reason a binary cannot be smuggled in as text.

### 404, never 403

A file that does not exist and a file owned by somebody else produce the same
response. A 403 would confirm that an id is real, which turns the id space into
an oracle for discovering which files exist.

This is structural, not a convention: every repository method takes `ownerId`
as a required parameter, and mutations use `updateMany` so the ownership
predicate lives in the SQL statement rather than in an `if` that follows a read.
There is no point in the code where a service holds a row it was not entitled
to read.

### Downloads are always attachments — with one narrow exception

The redirect target forces `Content-Disposition: attachment` and
`Content-Type: application/octet-stream`. A stored `.html` or `.svg` would
otherwise execute in the storage origin — the classic path from "file upload" to
stored XSS.

Image thumbnails need the opposite of that, so they get their own route rather
than a flag on the download one. Inline delivery has to be asked for by name, at
a call site that can be audited:

|              | `…/download-url`           | `…/preview-url`                                          |
| ------------ | -------------------------- | -------------------------------------------------------- |
| Types        | anything stored            | **raster images only** — jpeg, png, gif, webp, avif, bmp |
| Disposition  | `attachment`               | `inline`                                                 |
| Content type | `application/octet-stream` | the verified image type                                  |
| Consumed by  | a navigation               | an `<img>` tag                                           |
| Lifetime     | 60 s                       | 60 s                                                     |

Three things keep the exception narrow. The decision is made on the content type
the **server established by reading the bytes**, never on what the client
declared — so a file cannot talk its way into being served inline. **SVG is
excluded**: it is XML that can carry `<script>`, and it is the one image format
that is an XSS vector. And a preview is rendered through `<img>`, which decodes
to pixels and never executes a response whatever the bytes turn out to be.

Everything else — documents, archives, video, text — still downloads and never
renders.

There are two download routes for one file, because there are genuinely two
kinds of client:

| Route                          | Answers            | For                                                 |
| ------------------------------ | ------------------ | --------------------------------------------------- |
| `GET /files/{id}/download`     | `302` to storage   | curl, CLIs, anything that can set a header          |
| `GET /files/{id}/download-url` | `200` with the URL | browsers — a navigation cannot carry a bearer token |

Both call one service method, so there is one authorisation rule.

### Argon2id, with a timing equaliser

Argon2id rather than bcrypt because it is memory-hard: bcrypt's cost is CPU time
only, which GPUs parallelise cheaply. Parameters are OWASP's current baseline
(m=19456, t=2, p=1).

A login for an address that does not exist verifies against a precomputed dummy
hash before answering. Without it, response time alone tells an attacker which
emails are registered.

### Refresh tokens rotate, and a replay revokes the family

The access token is a 15-minute JWT held **in memory** by the client — never
`localStorage`, never a readable cookie. It dies with the tab.

The refresh token is an httpOnly cookie, stored server-side only as a SHA-256
digest. Every refresh mints a new token and revokes the one presented. If an
already-rotated token comes back, two parties hold it and there is no way to
tell which is the owner — so the entire token family is revoked and both are
forced to sign in again.

The web client deduplicates concurrent refreshes for the same reason: without
that, two requests getting a 401 together would each start a refresh, and the
second would present a token the first had already consumed — the app would log
itself out.

### Cursor pagination

Offset pagination gets slower as the table grows and silently skips or repeats
rows when items are inserted between requests — which is exactly what happens on
a list the user is actively uploading to.

The keyset predicate follows whichever column is being sorted on, with the row
id as a tie-breaker so the ordering is total. One composite index per sort
option means the predicate and the `ORDER BY` are served by the same index.

### Storage is behind an interface

Business logic depends on `StorageProvider`, never on the AWS SDK. Two concrete
benefits: swapping providers is one new file, and the test suite drives the
entire upload lifecycle against an in-memory implementation — no network, no
containers, no credentials — while still enforcing the size and content-type
conditions the real presigned policy carries.

---

## API

Base path `/api/v1`. Full reference at `/api/v1/docs`, also committed as
[`docs/openapi.json`](docs/openapi.json).

Every error uses one envelope. Clients branch on `code`; `message` is for humans
and may change.

```json
{
  "error": {
    "code": "QUOTA_EXCEEDED",
    "message": "This upload would exceed your storage quota",
    "details": [{ "path": "body.size", "message": "..." }],
    "requestId": "8f1c…"
  }
}
```

`requestId` matches the `X-Request-Id` response header and the server log line.

Status codes follow the tables in Microsoft's guide: `201` carries a `Location`,
`405` carries an `Allow`, `415` answers a body sent as something other than
JSON, and `406` answers an `Accept` header that cannot be satisfied.

### Authentication

|        |                    |                                                   |
| ------ | ------------------ | ------------------------------------------------- |
| `POST` | `/auth/register`   | Create an account and start a session             |
| `POST` | `/auth/login`      | Exchange credentials for a session                |
| `POST` | `/auth/refresh`    | Rotate the refresh token, mint a new access token |
| `POST` | `/auth/logout`     | Revoke this session                               |
| `POST` | `/auth/logout-all` | Revoke every session for the user                 |
| `GET`  | `/auth/me`         | Profile and storage usage                         |

### Files — all require a bearer token, all scoped to the caller

|          |                            |                                                            |
| -------- | -------------------------- | ---------------------------------------------------------- |
| `POST`   | `/files/uploads`           | Reserve a file, get an upload ticket                       |
| `POST`   | `/files/{id}/complete`     | Confirm and verify an upload                               |
| `GET`    | `/files`                   | List — `?q=&visibility=&sortBy=&sortOrder=&cursor=&limit=` |
| `GET`    | `/files/{id}`              | One file                                                   |
| `PATCH`  | `/files/{id}`              | Rename, change visibility, rotate the share token          |
| `DELETE` | `/files/{id}`              | Delete                                                     |
| `GET`    | `/files/{id}/download`     | `302` to a signed URL                                      |
| `GET`    | `/files/{id}/download-url` | The signed URL as JSON                                     |

### Sharing — no authentication

|       |                           |                                     |
| ----- | ------------------------- | ----------------------------------- |
| `GET` | `/share/{token}`          | Metadata for a publicly shared file |
| `GET` | `/share/{token}/download` | `302` to a signed URL               |

### Operations

|       |            |                                                   |
| ----- | ---------- | ------------------------------------------------- |
| `GET` | `/healthz` | Liveness — is the process working                 |
| `GET` | `/readyz`  | Readiness — are the database and bucket reachable |

---

## Data model

```
users ───┬── sessions        refresh tokens, hashed, rotated, family-tracked
         └── files           storage_key, original_name, content_type,
                             size, visibility, status, share_token,
                             upload_expires_at, deleted_at, purged_at
```

Three properties are worth calling out:

- **`storage_key` contains no user input.** It is `users/<uuid>/<uuid>`. Path
  traversal, dangerous extensions and key collisions are not defended against;
  they are impossible.
- **`share_token` is separate from `id`.** The file id never appears in a public
  link, and revoking is `SET share_token = NULL` — the credential ceases to
  exist rather than being flagged as inactive.
- **Deletes are soft.** The row leaves the API immediately, so a delete is one
  database write rather than a request that waits on a third-party network call.
  A background worker removes the object, and retries if storage is unavailable.

Indexes are declared in the schema, including a trigram GIN index for filename
search — an `ILIKE '%term%'` cannot use a B-tree, and a sequential scan over
every file a user owns is not an acceptable search.

---

## Security

Every item in the [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
and in [Microsoft's REST API design guide](https://learn.microsoft.com/en-us/azure/architecture/best-practices/api-design)
is walked through in **[docs/COMPLIANCE.md](docs/COMPLIANCE.md)**, with a pointer
to where it lives or a plain statement that it is not implemented. The table
below is the short version.

| Risk                   | Handling                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------- |
| Malicious filename     | Never used as a key or a path; validated for separators, control characters and NUL; extension denylist |
| Content-type spoofing  | Signature detection on the stored bytes; mismatch fails the upload and deletes the object               |
| Oversized upload       | `content-length-range` in the signed policy — enforced by storage, mid-transfer                         |
| Stored XSS via upload  | Attachment-only downloads, `application/octet-stream`, private bucket, separate origin                  |
| IDOR                   | Ownership is a `WHERE` clause, not an `if`; 404 for everything not yours                                |
| Share-link enumeration | 256-bit random tokens, not sequential ids                                                               |
| Public bucket exposure | Bucket is private; access only via presigned URLs valid for 60 seconds                                  |
| Credential theft       | Argon2id, httpOnly refresh cookie, in-memory access token, rotation with replay detection               |
| Brute force            | Per-route rate limits keyed on IP **and** submitted email                                               |
| Storage abuse          | Per-user quota that counts in-flight reservations as well as stored bytes                               |
| Transport and headers  | helmet, CORS allowlist (never a reflected origin), 64 kB body limit, no `X-Powered-By`                  |
| Log leakage            | Structured logs with credential fields redacted centrally                                               |

Configuration is validated by Zod at boot and the process refuses to start if it
is wrong. In production it additionally refuses plaintext origins, an insecure
cookie, and the example JWT secret.

---

## Tests

```bash
pnpm test              # 275 tests: 244 API, 31 web
pnpm test:api          # API only
pnpm test:web          # web only
pnpm --filter @sfs/api test:coverage
```

Integration tests run against a real Postgres — the suite creates and migrates
its own `sfs_test` database, inheriting host and port from your `.env` so it
works whatever ports you chose. Storage is the in-memory provider, so no
credentials or containers are needed for the object store.

The web tests cover the two pieces of client logic that are genuinely intricate
and invisible on screen: the API client's token handling, and the upload state
machine. They are deliberately not component tests — a layout is verified in a
browser, whereas a refresh storm that logs someone out is not.

What the tests are actually for:

- **Authorisation is asserted per route.** Every file endpoint is called with a
  second user's token against the first user's file id, and must answer 404.
- **Token replay is asserted end to end** — a rotated refresh token is captured
  the way a thief would hold one, replayed, and the whole family must die.
- **The upload policy is asserted, not just the plumbing.** The in-memory
  provider enforces the same size and content-type conditions the real signed
  policy carries, so weakening them fails a test rather than being discovered
  against real S3.
- **Pagination is walked to exhaustion** under a non-default sort, because that
  is where a keyset wired up for `createdAt` only goes wrong.
- **The preview exception is held narrow by tests**, not by a comment: a text
  file must answer 415, a shared non-image must answer 404, and a revoked link
  must stop previewing.
- **Every bypass the OWASP cheat sheet names has a test.** `shell.php.jpg`,
  null-byte truncation, `CON.png`, `crossdomain.xml`, `.htaccess-backup.png`,
  and the `css`/`swf`/`rhtml`/`shtml` extensions the Input Validation sheet
  lists.
- **The HTTP contract is asserted against the guide's own tables** — a `201`
  without a `Location`, or a `404` where `405` belongs, fails a test.
- **The 100 MB requirement has its own test**, not just a manual check: a
  104,857,600-byte object through reserve, verify, quota accounting, listing and
  a share link. A suite built only on small fixtures says nothing about a
  truncation or a size column that overflows.
- **Concurrent refreshes are asserted to collapse into one.** Two at once would
  present a rotated token twice, which the API correctly reads as theft — so the
  app would log itself out. That is a bug you cannot see until it happens to a
  real person.

Which test proves which requirement is mapped sentence by sentence in
[docs/COMPLIANCE.md](docs/COMPLIANCE.md), along with what is deliberately not
tested.

One implementation bug was found this way and fixed: the maintenance worker used
to mark a file purged even when deleting its object had failed, which would have
leaked the object permanently.

---

## Deploying

Step by step in **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**, including the two
things that actually break a deployment of this architecture: the bucket needs
CORS or uploads alone will fail, and signatures must name the host the browser
will use rather than the one the API uses.

One constraint worth knowing before choosing a provider: uploads use a presigned
POST, so storage must implement S3's `POST Object`. Amazon S3 and MinIO do;
**Cloudflare R2 does not**, and its compatibility page confirms it.

### Moving from MinIO to real S3

Nothing in the code changes. The API talks to MinIO through the AWS SDK, so
moving to Amazon S3 is environment only:

```diff
- S3_ENDPOINT=http://localhost:9000
- S3_PUBLIC_ENDPOINT=http://localhost:9000
- S3_FORCE_PATH_STYLE=true
+ # omit both endpoints entirely
+ S3_FORCE_PATH_STYLE=false
  S3_REGION=ap-southeast-1
  S3_BUCKET=your-bucket
```

The bucket must be private, and must allow `POST` and `GET` from the web app's
origin in its CORS configuration — browsers upload to it directly.

Also set for production: `NODE_ENV=production`, `COOKIE_SECURE=true`, a real
`JWT_ACCESS_SECRET` (`openssl rand -base64 48`), and `COOKIE_SAME_SITE=none` if
the API and the web app are on unrelated domains.

`docker-compose.prod.yml` builds and runs both apps from their `Dockerfile`s,
with migrations as a separate one-shot service. It runs alongside the
development stack on its own ports, which is how the deployment guide was
checked.

---

## Known limitations, and what I would do next

Stated plainly, because a take-home that claims to be finished is usually the
one that has not been thought about.

1. **Uploads are single-shot, not resumable.** A presigned POST is the right
   trade at this size: it is one request, and it is the only form that lets
   storage enforce a size limit. Past a gigabyte, or on a mobile connection that
   drops, S3 multipart upload becomes worth its extra complexity — create,
   presign each part, complete, abort on failure — at the cost of losing
   `content-length-range`. I would add it as a second strategy chosen by file
   size, not as a replacement.

2. **No malware scanning.** Type verification is not virus detection. The
   architecture already has the right seam for it: `complete` is the single
   place a file becomes visible, so a scan would go there — as a queued job that
   holds the file in `PENDING` until it clears, rather than inline.

3. **Rate limits are per-process.** In-memory counters mean a limit of 10
   becomes 30 across three instances. A Redis store for `express-rate-limit`
   fixes it and is a configuration change, not a rewrite.

4. **The maintenance worker assumes one instance.** It is bounded, idempotent and
   safe to run repeatedly, but two instances would duplicate work. Real
   deployments should run it as a separate process with the flag off in the API,
   or take an advisory lock.

5. **No file versioning or restore.** A delete is recoverable only until the
   next sweep. A trash retention window would be a `deleted_at` comparison in
   one query.

6. **Antivirus scanning is still absent.** OWASP asks for it and this does not
   have it. Type verification is not malware detection. `completeUpload` is the
   one place a file becomes visible, so a scan belongs there — as a queued job
   that holds the file in `PENDING` until it clears, not inline.

7. **Abuse reports are recorded, not worked.** There is no moderation queue and
   no notification; `reviewed_at` is a column nothing sets yet. The endpoint and
   the storage are real, the review process is not.

8. **The API image is 645 MB, and most of it is Prisma.** The client, its query
   engines and the CLI are ~200 MB before anything else. The application itself
   is a 285 KB bundle. Pinning `binaryTargets` to the deployment platform, and
   dropping the CLI in favour of a migration-only image, would take a large bite
   out of that — the migration image already exists as a separate build target,
   so the CLI is kept in the runtime image only because `prisma generate` has to
   run inside the deployed tree.

9. **`/auth/me` is the only place quota is read.** It is recomputed with an
   aggregate on each call. At a few thousand files per user this is fine; beyond
   that it wants a maintained counter on the user row.
