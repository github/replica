# ADR 0003: Public sharing through Hub exports and an isolated reader

Status: proposed on November 29, 2026. The Replica maintainers need to confirm the [open decisions](#open-decisions) before Hub integration starts.

## Context

A signed-in Hub user can create a public link to one successful Build. Anyone with the link can open that Build without signing in until the link expires or is revoked.

Today's links ([Build share links](../../hub/docs/share-links.md)) are `ShareLink` rows with a random UUID, a label, an expiry and a revocation tombstone. Hub serves them through the legacy Build-specific preview origin, which needs wildcard DNS and TLS that the Azure reference installation does not provision. Rails used `/share/:public_id` with the same idea and no password. No Rails share data was imported.

The [private prototype service](../../hub/docs/build-previews.md#private-prototype-service) now serves eligible Builds at `/previews/github/<repositoryId>/<runId>/`. These Builds are compiled for that exact path, so they do not work under a different path.

## Accepted requirements

- Hub stores share records and writes or revokes exports in a separate public export storage, using a container-scoped managed identity.
- A separate read-only public reader serves exports. It has no access to the Hub database, Hub secrets, private storage, or Hub APIs.
- The same Terraform and setup wizard install both. There is no separate lifecycle API.
- Normal multi-file prototypes with large asset sets work without a second bundle.
- Sharing never deletes or rewrites stored private Builds.

## Decision

```mermaid
flowchart LR
  user["Hub user"] --> hub["Hub API and worker"]
  hub --> db[("Hub database: share records")]
  hub -- "reads Build files" --> private[("Private Build storage")]
  hub -- "writes and revokes" --> exports[("Public export storage")]
  hubId["Hub identity: export contributor"] -.-> exports
  viewer["Link viewer"] -- "/s/shareId" --> reader["Public reader"]
  reader -- "reads by exact key" --> exports
  readerId["Reader identity: read only, no listing"] -.-> exports
  reader -. "no route" .-> hub
  reader -. "no grant" .-> private
  setup["Terraform and setup wizard"] -. "provisions" .-> exports
  setup -. "provisions" .-> reader
```

### Components and permissions

| Component | Can do | Cannot do |
| --- | --- | --- |
| Hub API and on-demand worker | Read Build files; create, overwrite and delete objects in the export container | Nothing new outside that container |
| Public export storage | Separate storage account and container; shared keys and anonymous access off | Serve anything without the reader |
| Public reader | Read exact export objects with its own identity | List, write or delete blobs; reach Hub, its database, Key Vault or private storage |

The reader runs from the Hub image with its own start command, like the private reader, but its modules import only Node built-ins, Express, zod, the Azure SDK and other public-share modules. A test enforces that import boundary.

### Storage layout and manifest

Each share is a self-contained copy. Two shares of one Build are two copies, so revoking or deleting one never affects the other and no reference counting is needed.

| Object | Written | Purpose |
| --- | --- | --- |
| `shares/<shareId>/files/<sha256>` | First, create-only | One served `dist/` file, named by its SHA-256 |
| `shares/<shareId>/manifest.json` | After every file | Immutable file index |
| `shares/<shareId>/policy.json` | Last; overwritten for changes | Activation, expiry, password and revocation |

The share is live only once `policy.json` exists, so a viewer never sees a partial export.

`manifest.json`, version 1:

```json
{
  "version": 1,
  "shareId": "6f2c…",
  "mount": "/previews/github/901/1201/",
  "entry": "/",
  "files": { "index.html": { "sha256": "…", "size": 812 }, "assets/app.js": { "sha256": "…", "size": 90211 } }
}
```

`policy.json`, version 1:

```json
{
  "version": 1,
  "shareId": "6f2c…",
  "state": "active",
  "expiresAt": "2026-12-06T08:00:00.000Z",
  "password": { "algorithm": "scrypt", "cost": 16384, "blockSize": 8, "parallelization": 1, "salt": "…", "hash": "…" }
}
```

`state` is `active` or `revoked`. `password` is `null` when the link has none. Hub never stores or exports a plaintext password.

### URL contract

Recommended: an opaque entry that leads into the Build's own mount on the public origin.

1. Hub gives out `https://<public-origin>/s/<shareId>`. The share ID is the existing random `publicId` UUID.
2. The reader checks the policy. For a password link, it asks for the password first.
3. The reader sets a host-only, HTTP-only cookie named `__Secure-replica-share-<shareId>` with `Path=<mount>` and redirects to `<mount><entry>`.
4. Every file request under the mount reads the share cookies the browser sent, rechecks each share's policy, and serves from the first active share whose mount matches.

Two shares of one Build use two cookies with the same path. Revoking one leaves the other working only for viewers who opened the other link. A password link's cookie holds an HMAC keyed by the stored password hash, so changing or removing the password ends existing password sessions.

Only Builds that the private prototype service can already serve are eligible, because their mount is verified. Hub shows "This Build can't be shared publicly" for every other Build. This rules out automatic rebuilds, response rewriting, framework internals and per-share wildcard DNS.

Trade-offs of this choice:

- After opening, the address bar shows the mount, which includes the numeric GitHub repository and workflow run IDs. These are not secret, but today's links reveal neither.
- All shares share one origin and its browser storage. A shared prototype's script can read storage of other shares and fetch other shares' files only within a browser that has already opened those shares. The private reader accepts the same trade-off.
- That includes password prompts. A shared prototype's script can open another share's password page in a same-origin window and read a password the viewer types there. A password therefore protects a link from people who only have the URL, not from other prototypes the same viewer opens.
- Same-origin script can also set many share cookies and hide real ones. This only breaks viewing in that browser.
- Public shares open top level. They cannot be framed and do not include Hub's Controls panel or review bridge.

Rejected alternatives: serving the mount without an entry cannot tell two shares apart and leaks repository identity in the link itself. Accepting only root-relative packages would exclude every current `proto/*` Build.

### Request checks

The reader runs these checks for every request, including assets and `HEAD`:

- The host and HTTPS scheme match the configured origin.
- The share ID, mount and file path are valid; files are read only by manifest key, never by request path, and storage is never listed.
- The policy is `active` and `expiresAt` is in the future, checked again after the file read.
- A password link has a valid cookie proof.
- File, manifest and policy reads are size-bounded and time out. Files share a 100 MiB in-memory allowance per process, and policies and manifests share a separate 24 MiB one. A file's reservation lasts until both its read and its response end.
- Wrong passwords are limited to 10 per caller address and link in 10 minutes, with at most 4 password checks running at once per replica.

Exact files are served first, then a directory's `index.html`. An extensionless document navigation falls back to the export's `index.html`. Missing assets return 404.

Responses send a strict content security policy, `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`, `frame-ancestors 'none'` and `Cache-Control: private, no-cache` with a content-hash ETag, so browsers revalidate and policy checks still run. The reader sets only its own share cookies and ignores all others.

### Revocation

Hub revokes by overwriting `policy.json` with `state: "revoked"` during the user's request; a worker retries if the write fails and the UI shows the revocation as pending. Each reader replica caches a policy for at most 5 seconds, so revocation reaches every replica within 5 seconds of the write. Expiry is exact because it is compared on each request. Bytes already sent cannot be recalled. A worker then deletes the copied files according to the retention decision. Private Builds and Hub share records are never deleted.

## Pull requests

| PR | Scope | Depends on |
| --- | --- | --- |
| 1. Public reader and export contract | Reader, start command, manifest and policy schemas, storage keys, password hashing, adapters, tests and docs. Not deployed or enabled. | None |
| 2. Hub export and share records | Additive `ShareLink` columns for backend, export state and password flag; export and revoke jobs; share API and **Share links** UI; eligibility message; legacy links unchanged | PR 1 contract |
| 3. Terraform and setup wizard | Export storage account and container, reader Container App and identity, container-scoped grants, public hostname, settings on Hub and reader, disabled by default | PR 1 start command and settings |

PR 2 and PR 3 can proceed in parallel after PR 1. Enabling public sharing needs all three, plus a non-production end-to-end check with a real framework-built `proto/*` Build.

## Open decisions

| Decision | Recommended default |
| --- | --- |
| Can an active link's expiry be extended? | No. Create a new link. This matches today's rule that deadlines never grow. |
| Password support | Optional per link, at least 8 characters, set at creation and replaceable or removable later. Accept the shared-origin exposure above. |
| Copied data after revocation or expiry | Delete the export's files within 24 hours. Keep the Hub record for history. Re-sharing makes a new copy. |
| Viewing during a Hub outage | Yes. The reader needs only storage. Revocations made during an outage wait until Hub returns. |
| Public hostname | A registrable domain separate from Hub's, so public prototypes are never same-site with Hub. |
| Existing `ShareLink` rows | Leave them on the legacy backend unchanged. Do not convert or redirect them to exports. |
| Visible mount path after opening | Accept it; hiding it needs rewriting or rebuilds. |
