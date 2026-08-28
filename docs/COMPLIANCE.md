# Compliance with the two cited resources

The assignment names two documents. This file walks both of them line by line
and points at where each item is implemented, or says plainly that it is not.

- [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
- [Best practices for RESTful web API design](https://learn.microsoft.com/en-us/azure/architecture/best-practices/api-design)

The File Upload sheet defers to the
[Input Validation Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html)
for parsing extensions, so that one is covered too.

---

## OWASP File Upload Cheat Sheet

### The introduction's checklist

| Principle                                                  | Where                                                        | Notes                                                                                                                                                                                                                            |
| ---------------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| List allowed extensions; only safe, business-critical ones | `packages/contracts/src/constants.ts` → `EXTENSIONS_BY_MIME` | An allowlist keyed by content type. The extension and the declared type must agree, so `report.pdf` cannot be declared `image/png`.                                                                                              |
| Apply input validation before validating extensions        | `packages/contracts/src/files.ts` → `filenameSchema`         | Length, characters, traversal and reserved names are checked before the extension is looked at.                                                                                                                                  |
| Validate the file type; don't trust `Content-Type`         | `apps/api/src/modules/files/content-inspector.ts`            | The first 4 KB are read back from storage and matched by signature. The declared type is kept separately for auditing and never overwrites the detected one.                                                                     |
| Change the filename to one the application generates       | `files.service.ts` → `createUpload`                          | Storage key is `users/<uuid>/<uuid>`. No user input reaches it.                                                                                                                                                                  |
| Set a filename length limit; restrict characters           | `filenameSchema`                                             | 255 characters. No NUL, control characters, path separators, consecutive periods, leading period or hyphen, trailing period.                                                                                                     |
| Set a file size limit                                      | `s3.provider.ts` → `content-length-range`                    | Enforced by object storage during the transfer, signed for exactly the size that was reserved. Re-checked against the measured size on completion.                                                                               |
| Only allow authorised users to upload                      | `middleware/require-auth.ts`, `files.routes.ts`              | The whole files router is behind `requireAuth`.                                                                                                                                                                                  |
| Store files on a different server, outside the webroot     | `lib/storage/s3.provider.ts`                                 | A private S3-compatible bucket on its own origin. Nothing is written to the application's filesystem.                                                                                                                            |
| For public access, map an id to the file through a handler | `modules/shares/`                                             | A share token resolves to a storage key inside the application. The key is never exposed.                                                                                                                                        |
| Run the file through antivirus or a sandbox                | **Not implemented**                                          | Stated in the README's limitations. `completeUpload` is the single seam where a file becomes visible, which is where a scan would attach.                                                                                        |
| Run applicable types through CDR                           | **Not implemented**                                          | Out of scope for this assignment; recorded rather than quietly skipped.                                                                                                                                                          |
| Keep libraries securely configured and up to date          | `.github/workflows/ci.yml`                                   | `pnpm audit --audit-level moderate` is a build gate. It found a real infinite-loop advisory in `file-type`, a runtime dependency on the upload-inspection path; that and every other finding were fixed rather than muted.       |
| Protect the upload from CSRF                               | By construction                                              | Uploads authenticate with a bearer token in a header, which a cross-site form cannot set. The refresh cookie is `SameSite=Lax`, so it is not sent on cross-site POSTs. There is no cookie-authenticated state-changing endpoint. |

### Threats the sheet enumerates

| Threat                                             | Handling                                                                                                                                                                       |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Exploiting the file parser                         | Nothing is parsed. The only read is 4 KB for signature detection; files are never decoded, resized, or unpacked.                                                               |
| Using the file for phishing                        | Downloads are attachments with a generic content type, so a stored page cannot render. Preview is limited to raster images.                                                    |
| ZIP bombs, XML bombs, huge files                   | Nothing is decompressed. Size is capped by the signed policy and by a per-user quota that counts in-flight reservations.                                                       |
| Overwriting an existing file                       | Every upload gets a fresh UUID key. A collision would need a UUID collision.                                                                                                   |
| Client-side active content endangering other users | SVG and every HTML-ish extension are refused; downloads are `Content-Disposition: attachment` with `application/octet-stream`; storage is a separate origin.                   |
| Public disclosure of other files                   | Tokens are 256-bit random and unrelated to file ids. Listing is scoped by owner in SQL.                                                                                        |
| DoS by requesting many files                       | `publicShareRateLimit` and `downloadRateLimit`. The sheet asks for request limits on the download service specifically.                                                        |
| Illegal or infringing content                      | `POST /api/v1/shares/{token}/reports` — the sheet asks that a service let people report illegal content and copyright owners report abuse. The share page carries the control. |

### Extension-validation bypasses the sheet names

| Bypass                             | Result                                                                                                     |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Double extension — `shell.php.jpg` | Rejected. `extensionSegmentsOf` checks every dot-separated segment, not only the last.                     |
| Null byte — `evil.php\0.png`       | Rejected: NUL is refused outright.                                                                         |
| Home-grown regex                   | Avoided. Validation is a sequence of named, individually tested predicates rather than one clever pattern. |

### Filename safety

Leading and trailing whitespace is trimmed rather than refused — it is a
copy-paste accident far more often than an attack, and trimming removes the
hazard. Everything else the sheet lists is refused: leading periods, sequential
periods, leading hyphens, and Windows device names (`CON`, `NUL`, `COM1`…),
plus the specific filenames the Input Validation sheet names (`crossdomain.xml`,
`clientaccesspolicy.xml`, `.htaccess`, `.htpasswd`, `web.config`).

All of it is covered by `apps/api/tests/unit/filename-validation.test.ts`.

### Input Validation Cheat Sheet, file-upload sections

| Item                                                                         | Where                                                         |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Filename uses an expected extension type                                     | `EXTENSIONS_BY_MIME` allowlist                                |
| Not larger than a defined maximum                                            | Signed policy + `MAX_FILE_SIZE_BYTES`                         |
| Validate ZIP before unzipping                                                | Nothing is ever unzipped                                      |
| Use a new filename on storage                                                | UUID storage key                                              |
| Client cannot specify the path                                               | The key is composed server-side                               |
| Analyse for malicious content                                                | Signature detection only; antivirus is a stated gap           |
| Serve images with the correct content type                                   | `createPreviewUrl` sends the verified type                    |
| Refuse `crossdomain.xml`, `clientaccesspolicy.xml`, `.htaccess`, `.htpasswd` | `RESERVED_FILENAMES`                                          |
| Refuse `aspx, asp, css, swf, xhtml, rhtml, shtml, jsp, js, pl, php, cgi`     | `BLOCKED_FILE_EXTENSIONS` — every one of those is on the list |
| Client-side validation for UX, server-side for security                      | `screenFile` in the browser; every rule re-checked by the API |

---

## Microsoft — Best practices for RESTful web API design

| Guidance                                                     | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Organise around resources; nouns, not verbs                  | `/files`, `/shares`, `/files/{id}/reports`. Two exceptions are discussed below.                                                                                                                                                                                                                                                                                                                                                                                                               |
| Plural nouns for collections                                 | `/files`, `/shares`. `/share` was renamed for this reason.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Keep relationships no deeper than collection/item/collection | Deepest path is `/shares/{token}/reports`.                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Don't mirror the database                                    | The API exposes files and shares. There is no `/users` collection, and `sessions` is not addressable at all.                                                                                                                                                                                                                                                                                                                                                                                  |
| GET → 200 / 404                                              | Yes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| POST → 201 with `Location`, or 200/204/400/405               | Yes. `POST /files/uploads` returns `Location: /api/v1/files/{id}`; `POST /auth/register` returns `Location: /api/v1/auth/me`.                                                                                                                                                                                                                                                                                                                                                                 |
| PUT → idempotent                                             | Not used. Updates are partial, so PATCH is the correct method.                                                                                                                                                                                                                                                                                                                                                                                                                                |
| PATCH → partial update                                       | `PATCH /files/{id}`, JSON merge-patch shaped.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| DELETE → 204 / 404                                           | Yes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 415 when the media type is unsupported                       | `requireJsonBody`. Runs before the JSON parser, which would otherwise ignore the body and produce a misleading validation error.                                                                                                                                                                                                                                                                                                                                                              |
| 406 when `Accept` cannot be satisfied                        | `requireJsonAcceptable`, on the JSON routes. Deliberately not on the redirecting ones — a browser following a download or loading an `<img>` describes what it wants at the end of the redirect.                                                                                                                                                                                                                                                                                              |
| 405 for a path addressed with the wrong method               | `useMethodNotAllowed`, per router, with an `Allow` header built from that router's own route table.                                                                                                                                                                                                                                                                                                                                                                                           |
| Asynchronous methods → 202 + status endpoint                 | Not applicable. Uploads are a three-step protocol with an explicit confirmation, not a long-running server-side job.                                                                                                                                                                                                                                                                                                                                                                          |
| Pagination with meaningful defaults and an upper limit       | `limit` defaults to 20, caps at 100, and 400s beyond it. Cursor rather than `offset`, because offsets skip and repeat rows on a list the user is actively adding to — the README explains the trade.                                                                                                                                                                                                                                                                                          |
| Filtering                                                    | `?q=`, `?visibility=`                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Sorting                                                      | `?sortBy=`, `?sortOrder=`                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Field selection (`fields=`)                                  | **Not implemented.** Resources here are small and uniform; a projection parameter would add a validation surface for no measurable gain.                                                                                                                                                                                                                                                                                                                                                      |
| Partial responses — `Accept-Ranges`, `Range`, `HEAD`         | Provided by object storage. Downloads are a redirect to S3, which serves ranges and HEAD natively, so a 500 MB download resumes without the API being in the path.                                                                                                                                                                                                                                                                                                                            |
| HATEOAS                                                      | Implemented. Every file carries a `links` object naming what can be done with it next, varying with its state: no `preview` on a text file, no `share` on a private one. Keyed by relation rather than the guide's array, because a typed client reads `links.download.href` more naturally than it searches a list. Hrefs are relative — the API does not know which host a client reached it on, and deriving one from a request header is how absolute links come to point somewhere else. |
| Versioning                                                   | URI versioning: `/api/v1`. Chosen over header or media-type versioning because it is visible in a log, a bug report and a browser address bar.                                                                                                                                                                                                                                                                                                                                                |
| Distributed tracing / correlation headers                    | `X-Request-Id` is accepted inbound, generated when absent, echoed on the response, attached to every log line, and returned in every error body.                                                                                                                                                                                                                                                                                                                                              |
| OpenAPI                                                      | `docs/openapi.json`, served at `/api/v1/docs`, generated from the same Zod schemas the server validates with.                                                                                                                                                                                                                                                                                                                                                                                 |

---

## Which test proves which requirement

The suite is 275 tests: 244 against the API with a real Postgres, 31 against the
web client. This maps them onto the assignment sentence by sentence, so a claim
can be checked rather than taken.

### The brief's core requirements

| Requirement                                                                 | Proved by                                                                                                                                   |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| "authenticated users can upload…"                                           | `files.test.ts > the upload lifecycle` — reserve, transfer, verify; and every file route rejected without a token                           |
| "…register"                                                                 | `auth.test.ts > POST /auth/register` — creation, duplicate email, case-insensitive duplicates, the hash never returned                      |
| "…log in"                                                                   | `auth.test.ts > POST /auth/login` — including that a wrong password and an unknown account answer identically                               |
| "…manage"                                                                   | `files.test.ts > renaming and deleting`, `http-semantics.test.ts > renaming cannot change what a file claims to be`                         |
| "organize them in their personal dashboard"                                 | `folders.test.ts` (40) — the tree, cycle prevention, depth, recursive delete; `files.test.ts > listing, search and pagination` — paging walked to exhaustion under a non-default sort |
| "control whether each file is public or private"                            | `share.test.ts > publishing a file`, `> revoking a share link`; `shared-folders.test.ts > changing a link after it has been sent`            |
| "public files accessible via a shareable link"                              | `share.test.ts > anonymous access to a shared file`; `shared-folders.test.ts > opening a shared folder` — a whole folder, browsed with no account |
| "private files only accessible to their owner through proper authorization" | `files.test.ts > authorization` — a second user's token against every file route, each answering 404; `shared-folders.test.ts > the boundary a link draws` — a live token handed a real id outside the share, also 404 |
| **"at least 100 MB"**                                                       | `large-upload.test.ts` — a 104,857,600-byte object through the whole lifecycle, its quota accounting, its listing, and its share link       |
| "appropriate validation"                                                    | `filename-validation.test.ts` (39), `validation.test.ts` (24), `content-inspector.test.ts` (8)                                              |
| "upload progress"                                                           | `upload-manager.test.ts > the three phases of an upload` — progress reported as a percentage of the whole file                              |
| "error handling"                                                            | `upload-manager.test.ts > when something goes wrong`, `api-client.test.ts > turning a failure into something a person can read`, `edge-cases.test.ts` — duplicate names, racing deletes, storage failing under a request |
| The account itself                                                          | `users.test.ts` (18) — profile, preferences, avatar inspection and replacement, password change revoking other sessions                     |
| Deleting is reversible                                                      | `trash-and-content.test.ts` — the retention window, restore, purge, and that a restored file does not bring its old link back              |
| Signing in with Google                                                      | `google-oauth.test.ts` — state, PKCE and scopes; `auth.test.ts > sign-in providers` — routes absent and button hidden when unconfigured    |

### The OWASP File Upload Cheat Sheet

| Principle                                     | Proved by                                                                                                                                                   |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Allowed-extension list                        | `filename-validation.test.ts > the extension allowlist` — including that a file with no extension is refused                                                |
| Double extension (`shell.php.jpg`)            | `> extension bypasses named by OWASP` — every segment checked, not only the last                                                                            |
| Null-byte truncation                          | same group                                                                                                                                                  |
| Don't trust `Content-Type`                    | `content-inspector.test.ts` — a ZIP declared as an image, an image declared as text, binary smuggled as text                                                |
| Application-generated filename                | `files.test.ts > derives a storage key that contains none of the user-supplied name`                                                                        |
| Filename length and characters                | `> names that are hostile to a filesystem or a shell` — leading period, leading hyphen, trailing period, device names, reserved filenames                   |
| File size limit                               | `> signs the upload policy for exactly the size that was reserved`, `> rejects an object larger than the configured maximum`                                |
| Only authorised users may upload              | `files.test.ts > requires authentication on every file route`                                                                                               |
| Public retrieval through a handler, not a key | `share.test.ts > discloses nothing about the owner or the file beyond what is needed`                                                                       |
| Upload **and download** request limits        | `rate-limits.test.ts` — the limiter is switched on for that file and asserted to engage                                                                     |
| Report illegal or infringing content          | `share.test.ts > reporting a shared file`                                                                                                                   |
| Stored active content cannot execute          | `content-disposition.test.ts` — attachment always, header injection neutralised; `files.test.ts > image previews` holds the inline exception to raster only |

### Microsoft's REST API design guide

| Guidance                                     | Proved by                                                                                                      |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| POST → 201 with `Location`                   | `http-semantics.test.ts > 201 responses point at what they created` — and that the URI it returns is fetchable |
| 415 for an unsupported media type            | `> 415 Unsupported Media Type`                                                                                 |
| 406 when `Accept` cannot be satisfied        | `> 406 Not Acceptable` — including that redirect routes are exempt                                             |
| 405 with `Allow`                             | `> 405 Method Not Allowed` — and that a path which genuinely does not exist still answers 404                  |
| DELETE → 204 / 404                           | `files.test.ts > renaming and deleting`                                                                        |
| Pagination with a default and an upper limit | `files.test.ts > rejects a page size beyond the maximum`, `> walks every file exactly once across pages`       |
| Filtering and sorting                        | `> searches filenames case-insensitively`, `> sorts by filename in both directions`                            |
| HATEOAS                                      | `http-semantics.test.ts > resources carry links to what can be done next` — links vary with state, and resolve |
| Correlation header                           | `operations.test.ts > echoes a caller-supplied request id`, and refuses one unsafe to echo                     |

### What has no test, and why

| Not tested                      | Reason                                                                                                                                                                                                                                                                |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The S3 provider against real S3 | The suite runs against the in-memory provider. Its behaviour was checked by hand against MinIO — a 150 MB upload, an `EntityTooLarge` rejection, a signed download — and the production composition was run end to end. Automating it would need a container per run. |
| TLS, and a cross-domain cookie  | Needs real domains and certificates.                                                                                                                                                                                                                                  |
| Antivirus scanning              | Not implemented; recorded as a gap rather than covered.                                                                                                                                                                                                               |
| The Google token exchange       | Needs a real authorization code from Google. What can be proved without them — `state`, the PKCE challenge, the scopes, and that an unconfigured deployment mounts nothing — is tested; the exchange itself was exercised by hand against a real client.              |
| Rendering of any component      | Deliberate. A layout is checked in a browser; what is tested is the logic no screenshot can show.                                                                                                                                                                     |

---

### Audited against the brief

A pass over the assignment text found five gaps, all since closed:

| Gap                                                                                 | Criterion it touched                        |
| ----------------------------------------------------------------------------------- | ------------------------------------------- |
| The API could rename a file; the UI offered no way to                               | "organize them in their personal dashboard" |
| Sorting existed only in the list view, so switching to the grid silently removed it | Frontend UX                                 |
| List rows responded to a click but not to a keyboard                                | Frontend UX / accessibility                 |
| An expired session showed as a file-loading error and left the person stranded      | Error handling and edge cases               |
| The whole frontend had no tests                                                     | Engineering practices                       |

### Two deliberate deviations

**`POST /files/{id}/complete` uses a verb.** The guide prefers nouns and then
allows that "it might not be possible to map every operation to a specific
resource… you should use these forms of URIs sparingly." Confirming an upload is
a state transition on a reservation, and the alternatives — `PUT
/files/{id}/status`, or overloading `PATCH /files/{id}` which already renames and
changes visibility — read worse at the call site than the thing they describe.
This is one of two such URIs in the API.

**`GET /files/{id}/download` and `/download-url` do the same work twice.** The
guide would prefer one representation per resource. There are genuinely two
clients: anything that can set a header follows the redirect, and a browser
cannot attach a bearer token to a navigation, so a single-page client must fetch
the URL and then navigate. Both call one service method, so there is one
authorisation rule and no way for them to disagree.
