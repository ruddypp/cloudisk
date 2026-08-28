# Architecture

Companion to the README. The README says what was decided; this says how the
pieces fit together and where to look when changing something.

---

## Repository layout

```
secure-file-storage/
├── apps/
│   ├── api/                    Express 5 · TypeScript · Prisma · Zod
│   │   ├── prisma/
│   │   │   ├── schema.prisma       users, sessions, verifications, folders,
│   │   │   │                       files, shares, abuse reports
│   │   │   ├── migrations/         applied in order by `migrate deploy`
│   │   │   └── seed.ts             demo account, refuses to run in production
│   │   ├── src/
│   │   │   ├── config/env.ts       Zod-validated configuration, fails at boot
│   │   │   ├── lib/
│   │   │   │   ├── errors.ts       AppError hierarchy → HTTP status + code
│   │   │   │   ├── crypto.ts       token generation and hashing
│   │   │   │   ├── cursor.ts       opaque keyset cursors
│   │   │   │   ├── logger.ts       pino, with credential redaction
│   │   │   │   ├── mail/           Mailer + Resend and console transports
│   │   │   │   ├── prisma.ts       one pooled client per process
│   │   │   │   └── storage/        StorageProvider, S3, in-memory, and the
│   │   │   │                       wrapper that turns any failure into 503
│   │   │   ├── middleware/         request context, validate, errors, limits, auth
│   │   │   ├── modules/
│   │   │   │   ├── auth/           passwords, tokens, cookies, sessions,
│   │   │   │   │                   email verification, Google sign-in
│   │   │   │   ├── users/          the account: profile, avatar, password
│   │   │   │   ├── folders/        the tree, and the rules that keep it one
│   │   │   │   ├── files/          upload lifecycle, listing, trash, content
│   │   │   │   ├── shares/         links — `shares.*` for the owner,
│   │   │   │   │                   `share-access.*` for whoever holds one
│   │   │   │   └── health/         liveness and readiness
│   │   │   ├── jobs/maintenance.ts reaper for abandoned uploads and deletions
│   │   │   ├── openapi/            spec built from the same Zod schemas
│   │   │   ├── app.ts              the Express app — importable by tests
│   │   │   └── server.ts           port binding, worker, graceful shutdown
│   │   └── tests/                  unit + integration, real Postgres
│   └── web/                    Next.js 15 · React 19 · Tailwind 4
│       ├── app/                    routes: (auth), dashboard, s/[token]
│       ├── components/             grid, list, viewer, menus, dialogs, tray
│       ├── public/assets/          the brand mark, as SVG
│       └── lib/                    api client, auth context, upload manager,
│                                   selection, folders, shares, trash
├── packages/contracts/         Zod schemas + types, imported by both apps
└── docs/                       this file, and the generated OpenAPI document
```

---

## Request path

```
                       ┌──────────────────────────────────────────┐
   HTTP request ──────▶│ requestContext   id + bound logger        │
                       │ pino-http        access log               │
                       │ helmet           security headers         │
                       │ cors             origin allowlist         │
                       │ express.json     64 kB — metadata only    │
                       │ cookieParser     refresh cookie           │
                       │ rateLimit        per-route budgets        │
                       └───────────────────┬──────────────────────┘
                                           ▼
                       ┌──────────────────────────────────────────┐
                       │ router  →  validate(schemas)              │
                       │         →  requireAuth        who         │
                       │         →  controller         HTTP only   │
                       │         →  service            rules       │
                       │         →  repository         SQL         │
                       └───────────────────┬──────────────────────┘
                                           ▼
                       ┌──────────────────────────────────────────┐
                       │ errorHandler   AppError → status + code   │
                       │                anything else → 500        │
                       └──────────────────────────────────────────┘
```

`validate` replaces `req.body` / `req.query` / `req.params` with the parsed
output, so a handler can only read values that a schema produced. Unknown keys
are stripped rather than ignored.

`requireAuth` establishes _who_ the caller is and stops there. It never decides
what they may do — that lives in the service, expressed as an ownership
predicate in the query itself.

---

## The upload lifecycle as a state machine

```
                   POST /files/uploads
                          │
                          ▼
                     ┌─────────┐
                     │ PENDING │──── upload_expires_at passes ────┐
                     └────┬────┘                                  │
                          │ POST /files/{id}/complete             │
                          ▼                                       ▼
            ┌─────────────────────────────┐              ┌────────────────┐
            │ HEAD object                 │              │ maintenance    │
            │ read first 4 KB             │              │ worker reaps:  │
            │ detect signature            │              │ delete object, │
            │ re-check quota              │              │ free the quota │
            └───────┬─────────────┬───────┘              └────────────────┘
                    │ agrees      │ disagrees
                    ▼             ▼
               ┌───────┐     ┌────────┐
               │ READY │     │ FAILED │  object deleted immediately
               └───┬───┘     └────────┘
                   │ DELETE /files/{id}
                   ▼
            deleted_at set  ──▶  worker purges object  ──▶  purged_at set
```

Only `READY` rows appear in listings, downloads, or behind a share link.
`PENDING` and `FAILED` are bookkeeping.

Two ordering rules in the worker matter:

- An abandoned reservation is marked `FAILED` **whether or not** its object was
  deleted, because that is what releases the quota. `purged_at` is stamped only
  on a successful delete.
- A soft-deleted row is marked purged **only** after storage confirms the
  delete. Marking it earlier would take it out of the retry queue and leak the
  object — this was a real bug, caught by a test that simulates storage being
  down.

---

## Authentication and session state

```
  login / register
        │
        ▼
   ┌─────────────────────────────┐        ┌──────────────────────────────┐
   │ access token                │        │ refresh token                │
   │ JWT, HS256, 15 min          │        │ 256-bit random, 30 days      │
   │ returned in the JSON body   │        │ httpOnly cookie              │
   │ held in memory by the client│        │ stored as SHA-256 only       │
   │ never persisted anywhere    │        │ rotated on every use         │
   └─────────────────────────────┘        └───────────┬──────────────────┘
                                                      │
                                          ┌───────────▼──────────────────┐
                                          │ family_id groups every token │
                                          │ derived from one login       │
                                          │                              │
                                          │ replay of a rotated token    │
                                          │   → revoke the whole family  │
                                          └──────────────────────────────┘
```

Google sign-in produces the same pair of tokens by a different route: an
authorization code exchange with PKCE, whose `state` lives in a short-lived
httpOnly cookie scoped to the callback path. An account matched that way is
keyed on Google's subject id rather than on the address, because an address can
be reassigned and a subject id cannot.

Access tokens are deliberately **not** checked against the database per request.
That is what lets the API scale horizontally without a shared session store.
Revocation is handled on the refresh token, which is stateful, so the worst case
for a revoked session is one remaining access-token lifetime.

The web client deduplicates concurrent refreshes. Without that, several requests
getting a 401 together would each start a refresh, and the second would present
a token the first had already consumed — which the API correctly reads as theft
and answers by revoking the family. The app would log itself out.

---

## Storage abstraction

```
  FilesService       ──┐
  ShareAccessService ──┼──▶ ResilientStorageProvider ──▶ StorageProvider
  UsersService       ──┤                                  ├── S3StorageProvider
  Maintenance        ──┘                                  └── InMemoryStorageProvider
```

The interface is eight methods: issue an upload ticket, write a small object,
stat, read a prefix, sign a download URL, sign a preview URL, delete, and a
health check. Business logic never imports the AWS SDK.

Every provider is wrapped once, at the point it is installed. The wrapper turns
any failure that is not already a deliberate refusal into a
`StorageUnavailableError`, so a provider that forgets to translate its own
errors produces a 503 — "try again" — rather than a 500 — "we are broken". A
client that cannot tell those two apart retries the wrong things.

The in-memory implementation is not a stub. It enforces the same conditions the
real presigned policy carries — the size range, the pinned content type, the
ticket expiry — so the whole upload lifecycle is exercised in tests with no
network, and weakening the policy fails a test rather than being discovered in
production.

`S3StorageProvider` keeps two clients: one for server-side calls, which may use
an internal address, and one purely for signing URLs the browser will fetch. A
signature is bound to its host, so signing with the internal host would produce
URLs that are valid for an address the user's machine cannot resolve.

---

## Where to change things

| Task                                        | Start here                                                                                                 |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Add an accepted file type                   | `packages/contracts/src/constants.ts`, then the equivalence groups in `modules/files/content-inspector.ts` |
| Change size or quota limits                 | `apps/api/.env` — both are configuration, not constants in code                                            |
| Add an endpoint                             | The module's `*.routes.ts`, then controller → service → repository, then `openapi/document.ts`             |
| Add an error case                           | `packages/contracts/src/errors.ts`, then throw the matching `AppError` subclass                            |
| Swap object storage                         | One new class implementing `StorageProvider`, wired in `lib/storage/index.ts`                              |
| Change what a file looks like over the wire | `modules/files/files.mapper.ts` — the single place a row becomes a payload                                 |
