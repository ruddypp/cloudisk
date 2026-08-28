# Deployment

Four things have to exist: Postgres, an S3-compatible bucket, the API, and the
web app. Everything below was run end to end before it was written down — what
was verified is listed at the bottom.

---

## The two things that actually break a deployment

Everything else in this document is routine. These two are not, and both are
consequences of the architecture: **the browser talks to object storage
directly, and the API never sees the bytes.**

### 1. The bucket needs CORS, or uploads fail and nothing else does

Sign-in works. The file list works. Downloads work. Uploads fail at the
transfer step with a message the browser will not let JavaScript read — because
the browser refuses to POST across origins to a bucket that has not said it may.

Set this on the bucket, with your real web origin:

```json
[
  {
    "AllowedOrigins": ["https://app.example.com"],
    "AllowedMethods": ["POST", "GET", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag", "Location"],
    "MaxAgeSeconds": 3000
  }
]
```

```bash
aws s3api put-bucket-cors --bucket your-bucket --cors-configuration file://cors.json
```

`POST` is the one that matters. The upload is a presigned POST, not a PUT.

### 2. Sign for the host the browser will use, not the one the API uses

The API reaches storage over whatever network it is on. The browser reaches it
over the internet. A signature is bound to the host it was made for, so signing
with the internal address produces URLs that are valid for an address the user's
machine cannot resolve.

That is what `S3_PUBLIC_ENDPOINT` is for:

|               | The API's own calls                            | URLs handed to a browser |
| ------------- | ---------------------------------------------- | ------------------------ |
| Setting       | `S3_ENDPOINT`                                  | `S3_PUBLIC_ENDPOINT`     |
| Inside Docker | `http://minio:9000`                            | `http://localhost:9002`  |
| On Amazon S3  | omit both — the SDK resolves the real endpoint |                          |

Omit both on real S3. They exist for MinIO and for anything else self-hosted.

---

## Choosing storage

The upload uses a **presigned POST**, because a POST policy carries
`content-length-range` and so the size limit is enforced by storage during the
transfer. A presigned PUT cannot express that. The cost of that choice is that
the provider must implement S3's `POST Object` operation, and not all do.

|                         | Presigned POST | Notes                                                                                                                                                                                                     |
| ----------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Amazon S3**           | Yes            | The reference implementation. Recommended.                                                                                                                                                                |
| **MinIO** (self-hosted) | Yes            | What development and the production compose use.                                                                                                                                                          |
| **Railway Buckets**     | Yes            | Railway's own [upload guide](https://docs.railway.com/storage-buckets/uploading-serving) documents `createPresignedPost` with `content-length-range` — the exact pattern this application uses. CORS is set through the S3 API. |
| **Cloudflare R2**       | **No**         | Its [S3 compatibility page](https://developers.cloudflare.com/r2/api/s3/api/) lists `PutObject` and multipart, and no `PostObject`. This application would need a different upload strategy to run on R2. |
| Anything else           | Check          | Look for `POST Object` in the provider's S3 compatibility table before committing.                                                                                                                        |

If a provider without POST support is a requirement, the change is contained:
`StorageProvider.createUploadTicket` in `apps/api/src/lib/storage/` is the only
place that mints one, and the size limit would move from the signed policy to a
check against the measured object on `complete`. That is a weaker guarantee, and
the reason for the current choice.

---

## Configuration

The API validates its configuration at boot and **refuses to start** if it is
wrong, so a bad deployment fails immediately rather than at the first request.
In production it additionally rejects:

- `COOKIE_SECURE` anything but `true`
- any `CORS_ORIGINS` entry beginning `http://`
- a `JWT_ACCESS_SECRET` still holding the example value
- `COOKIE_SAME_SITE=none` without `COOKIE_SECURE=true`

```bash
NODE_ENV=production
PORT=4000
DATABASE_URL=postgresql://user:pass@host:5432/sfs?schema=public

WEB_APP_URL=https://app.example.com     # share links are built from this
CORS_ORIGINS=https://app.example.com    # exact origins, never a wildcard

JWT_ACCESS_SECRET=                      # openssl rand -base64 48
COOKIE_SECURE=true
COOKIE_SAME_SITE=lax                    # see below

S3_REGION=ap-southeast-1
S3_BUCKET=your-bucket
S3_ACCESS_KEY_ID=
S3_SECRET_ACCESS_KEY=
S3_FORCE_PATH_STYLE=false               # true only for MinIO

RESEND_API_KEY=                         # required: carries the sign-up code
MAIL_FROM=Cloudisk <no-reply@example.com>  # must be on a domain verified with Resend

ENABLE_MAINTENANCE_WORKER=true          # exactly one instance — see below
```

`RESEND_API_KEY` is mandatory in production. Without it the API selects the
console transport, which writes verification codes to the log instead of
sending them — so every sign-up would stall at the code screen. The environment
schema refuses to start rather than let that ship. Check the key before the
first deploy with `pnpm --filter @sfs/api mail:check you@example.com`.

And for the web app:

```bash
NEXT_PUBLIC_API_URL=https://api.example.com   # baked in at build time
API_INTERNAL_URL=http://api:4000              # server-rendered pages only
```

### Three settings that need a decision

**`COOKIE_SAME_SITE`.** Keep `lax` when the API and the web app share a
registrable domain — `api.example.com` and `app.example.com` do. Only if they
live on unrelated domains does the refresh cookie need `none`, and then
`COOKIE_SECURE` must be true. Getting this wrong means sign-in appears to work
and the session evaporates on the next page load.

**`NEXT_PUBLIC_API_URL` is compiled into the browser bundle.** It cannot be
changed by restarting the container; changing it means rebuilding the image.

**`ENABLE_MAINTENANCE_WORKER` on exactly one instance.** The worker reaps
abandoned uploads and purges deleted objects. It is idempotent and safe to run
repeatedly, but two instances duplicate the work. With more than one replica,
turn it off on all of them and run it as its own process.

---

## Optional integrations

Both are off unless configured, and both are refused at boot if configured
half-way — a partial client fails when somebody tries to use it, which is the
worst moment to find out.

### Email delivery (Resend)

Registration sends a six-digit code to the address being registered, and the
account holds no session until that code comes back.

| `RESEND_API_KEY` | Transport | Behaviour |
| ---------------- | --------- | --------- |
| empty | console | The code is written to the API log and returned in the registration response as `devCode`, so the flow is completable with nothing to sign up for. Refused in production. |
| set | Resend | The code is emailed. `devCode` is never populated. |

```
RESEND_API_KEY=re_xxxxxxxxxxxxxxxx
MAIL_FROM=Cloudisk <no-reply@your-verified-domain.com>
```

`MAIL_FROM` must sit on a domain verified with Resend. The default,
`onboarding@resend.dev`, works without verifying anything but delivers only to
the address that owns the Resend account — fine for a demo, useless for real
users. Deployed that way, everyone else's sign-up answers
`503 MAIL_UNAVAILABLE`: the account is not created, nothing is lost, and they
can try again once the sender is fixed. Confirm it before trusting it:

```bash
pnpm --filter @sfs/api mail:check you@example.com
```

It prints the transport in use and reports the provider's own error if the send
is refused, which is the difference between a wrong key, an unverified domain,
and an account still in test mode.

### Google sign-in

```
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=https://api.example.com/api/v1/auth/google/callback
```

Create an OAuth 2.0 Client ID of type **Web application** in the Google Cloud
console and register that redirect URI exactly — a single character of
difference is answered with `redirect_uri_mismatch`. While the consent screen is
in *Testing*, only addresses on its **Test users** list may sign in.

The web app asks `/api/v1/auth/providers` at runtime and draws the button only
if the server says it has a client, so there is one bundle for every deployment
and never a button that leads to a 404.

The flow is an authorization code exchange with PKCE. Three things carry its
security: a `state` value in an httpOnly cookie, without which anyone could
complete *their* Google login inside a victim's browser; the PKCE verifier,
which never leaves the server; and verification of the id token's signature
against Google's published keys, with the issuer and audience pinned.

Note that the environment is read once, at boot. Changing any of these values
means restarting the API, not just saving the file.

---

## Migrations run as their own step

Not on application start. At more than one replica they would race to apply the
same migration.

```bash
docker run --rm -e DATABASE_URL=... your-api-image \
  ./node_modules/.bin/prisma migrate deploy
```

`docker-compose.prod.yml` models this: a `migrate` service that runs the same
image with that command, and an `api` service that waits for it to exit
successfully.

---

## Three ways to run it

### A. One VPS, Docker Compose — simplest, no accounts to open

Everything on one machine, including MinIO for storage. A reverse proxy
(Caddy or nginx) terminates TLS for both apps.

```bash
git clone <repo> && cd secure-file-storage
cp .env.example .env                        # host ports, if the defaults clash
printf 'JWT_ACCESS_SECRET=%s\n' "$(openssl rand -base64 48)" >> .env
# set WEB_APP_URL, NEXT_PUBLIC_API_URL and S3_PUBLIC_ENDPOINT to real https URLs
docker compose -f docker-compose.prod.yml up -d --build
```

Storage must still be reachable from the browser at `S3_PUBLIC_ENDPOINT`, which
means MinIO needs its own hostname and certificate, and its CORS origin set.

### B. Railway (API, Postgres, bucket) and Vercel (web)

This is the path the repository is configured for: `railway.json` at the root
builds the API from its Dockerfile, and `apps/web/vercel.json` builds the web
app from inside the workspace.

**1. Railway — create the project**

On the project canvas, add three things:

| Add        | How                                                                   |
| ---------- | --------------------------------------------------------------------- |
| Postgres   | **+ New → Database → PostgreSQL**                                     |
| Bucket     | **+ New → Bucket** — pick a region; it cannot be changed later         |
| API        | **+ New → GitHub Repo**, pointing at this repository                   |

Leave the API service's **Root Directory** at `/`. The Dockerfile installs the
whole pnpm workspace, so the build context has to be the repository root;
`railway.json` tells Railway which Dockerfile to use.

**2. Railway — variables on the API service**

Postgres and the bucket both expose their values as references, so nothing is
copied by hand:

Postgres exposes its connection string as a reference, so it is never copied
by hand. The bucket does not: its values live in the service's **Credentials**
tab and have to be pasted in. A `${{Bucket.ENDPOINT}}` reference resolves to an
empty string rather than an error, and an empty endpoint fails at runtime as
`/readyz` reporting `storage: unavailable` with nothing to say why.

```
DATABASE_URL           = ${{Postgres.DATABASE_URL}}

S3_ENDPOINT            = <Endpoint URL from the bucket's Credentials tab>
S3_REGION              = <Region — "auto" is normal>
S3_BUCKET              = <Bucket Name>
S3_ACCESS_KEY_ID       = <Access Key ID>
S3_SECRET_ACCESS_KEY   = <Secret Access Key>
S3_FORCE_PATH_STYLE    = false

NODE_ENV               = production
WEB_APP_URL            = https://your-app.vercel.app
CORS_ORIGINS           = https://your-app.vercel.app
JWT_ACCESS_SECRET      = <openssl rand -base64 48>

COOKIE_SECURE          = true
COOKIE_SAME_SITE       = none

RESEND_API_KEY         = <from the Resend dashboard>
MAIL_FROM              = Cloudisk <no-reply@your-verified-domain>

RUN_MIGRATIONS_ON_START = true
```

Three of those are not obvious and all three break something if guessed:

- **`COOKIE_SAME_SITE=none`.** `*.up.railway.app` and `*.vercel.app` are
  separate sites, so the refresh cookie is a cross-site cookie and a browser
  will silently drop it under `lax`. The symptom is a session that appears to
  work until the first reload. `none` requires `COOKIE_SECURE=true`, which the
  environment schema enforces rather than trusts.
- **`S3_FORCE_PATH_STYLE=false`.** Railway Buckets use virtual-hosted URLs. Its
  Credentials tab says if a bucket predates that and needs path style.
- **`RUN_MIGRATIONS_ON_START=true`.** Railway deploys one service, so the API
  applies migrations on start. Keep `numReplicas` at 1 — the maintenance worker
  is single-instance by design, and concurrent migrations are best avoided even
  though Prisma takes a lock. See [Migrations](#migrations-run-as-their-own-step).

Do not set `PORT`. Railway injects its own — `8080` at the time of writing — and
the app follows it. The Dockerfile's `EXPOSE 4000` is the local default and not
what runs here, so when the generated domain asks which port to route to, the
answer is the one in the deploy log's `API listening on ...` line, not 4000.
Getting this wrong produces `502 Application failed to respond` from a service
whose own healthcheck is passing.

Then generate a public domain for the API service (**Settings → Networking**),
and use it as `NEXT_PUBLIC_API_URL` below.

**3. Railway — let the browser upload to the bucket**

Uploads go from the browser straight to the bucket, so the bucket's own CORS
policy decides whether they are allowed. It permits nothing until told:

```bash
# with the bucket's credentials in the environment
pnpm --filter @sfs/api storage:cors https://your-app.vercel.app
pnpm --filter @sfs/api storage:cors --show
```

Skip this and every other feature works while uploads fail in the browser with
a CORS error and nothing in the API log — the request never reached the API.

**4. Vercel — the web app**

| Setting          | Value                                       |
| ---------------- | ------------------------------------------- |
| Root Directory   | `apps/web`                                  |
| Framework        | Next.js (detected)                          |
| Build & install  | From `apps/web/vercel.json` — they step up to the workspace root so pnpm resolves `@sfs/contracts` |
| Environment      | `NEXT_PUBLIC_API_URL = https://<api>.up.railway.app` |

`NEXT_PUBLIC_API_URL` is inlined into the client bundle at build time, so
changing it needs a redeploy, not a restart.

**5. Close the loop**

The API's `CORS_ORIGINS` and `WEB_APP_URL` must name the Vercel domain, and the
bucket's CORS policy must name it too. A preview deployment gets a different
domain every time, so previews cannot call the API unless that exact domain is
added to both. That is deliberate: the alternative is allowing `*.vercel.app`
with credentials, which would let any project on Vercel call this API as its
users.

### B2. Other managed services

| Piece    | Where                   | Notes                              |
| -------- | ----------------------- | ---------------------------------- |
| Postgres | Neon, Supabase, RDS     | Any Postgres 14+                   |
| Storage  | Amazon S3               | Private bucket, CORS as above      |
| API      | Render, Fly.io          | From `apps/api/Dockerfile`         |
| Web      | Vercel                  | Set `NEXT_PUBLIC_API_URL` at build |

Run the migration command once per release, before the API rolls out.

### C. Verify locally first

The production composition runs alongside the development one, on its own
ports and its own volumes, which is how everything in this document was checked:

```bash
cat > prod.env <<'EOF'
POSTGRES_PORT=5434
MINIO_PORT=9002
API_PORT=4100
WEB_PORT=3100
WEB_APP_URL=https://app.example.com
NEXT_PUBLIC_API_URL=http://localhost:4100
S3_PUBLIC_ENDPOINT=http://localhost:9002
EOF
printf 'JWT_ACCESS_SECRET=%s\n' "$(openssl rand -base64 48)" >> prod.env

set -a; . ./prod.env; set +a
docker compose -p sfs-prod -f docker-compose.prod.yml up -d --build
curl -s localhost:4100/readyz
```

Tear it down with
`docker compose -p sfs-prod -f docker-compose.prod.yml down -v`.

---

## After deploying, check these in order

They are ordered so that each failure points at one cause.

1. `GET /readyz` returns `200` — the API can reach both Postgres and the bucket.
2. Register an account — the database is writable and migrations ran.
3. Sign out, sign in — the refresh cookie survives, so `COOKIE_SAME_SITE` and
   `COOKIE_SECURE` are right for your domains.
4. **Upload a file** — this is the CORS check. It is the one that fails.
5. Make it public, open the link in a private window — share links are built
   from `WEB_APP_URL`, so this catches a wrong value there.
6. Download it — presigned GET works and `S3_PUBLIC_ENDPOINT` is reachable.
7. Upload something over 100 MB — end to end at the size the brief asks for.

---

## Images

| Image      | Size   | Contents                                                    |
| ---------- | ------ | ----------------------------------------------------------- |
| API        | 645 MB | Node, a 348 KB bundle, and Prisma — client, engines and CLI |
| Web        | 311 MB | Next.js standalone output                                   |
| Migrations | —      | The API image with a different command                      |

Both run as a non-root user and carry no compiler or test tooling. The API image
is dominated by Prisma; the README records what it would take to reduce that.

---

## What was verified

Run against the production composition, not the development one:

- Both images build from a clean checkout, and `--frozen-lockfile` agrees with
  the manifests. An earlier drift between the two was caught this way.
- Migrations ran as a separate service and exited `0`; the API waited for it.
- The API's own healthcheck reported healthy; `/readyz` confirmed both the
  database and the bucket.
- A full upload: reserve → transfer straight to storage → verify. The signed URL
  named the browser-facing host while the API used the internal one, which is
  the endpoint split working.
- Sharing, anonymous download with byte-for-byte equality, inline preview, and
  an abuse report.
- The share page rendered on the server, reaching the API over the internal
  network.
- `NODE_ENV=production` and `COOKIE_SECURE=true` inside the running container,
  so the production guards were genuinely in force.

Not verified, because it needs real domains and certificates: TLS termination,
a cross-domain cookie configuration, and CORS against Amazon S3 rather than
MinIO.
