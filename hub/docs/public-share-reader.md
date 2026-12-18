# Public share reader

The public share reader lets anyone with a share link open one exported Build without signing in. It reads exported files from a separate public export storage and never contacts Hub. Hub writes those exports and gives out the reader's links when [public share exports](share-links.md#public-share-exports) are turned on; [ADR 0003](../../docs/adr/0003-public-sharing-export-reader.md) records the design and its accepted policies. Legacy [Build share links](share-links.md#legacy-links) are not served here.

## Export contract

Hub writes each share as a self-contained copy. The reader only reads these objects by exact name and never lists storage.

| Object | Contents |
| --- | --- |
| `shares/<shareId>/files/<sha256>` | One served `dist/` file, named by the SHA-256 of its bytes |
| `shares/<shareId>/manifest.json` | Version 1 index: `shareId`, the Build's private prototype `mount` (`/previews/github/<repositoryId>/<runId>/`), start page `entry` (normalized as Hub normalizes start pages), and each package path's `sha256` and `size`, for at most 2,000 files |
| `shares/<shareId>/policy.json` | Version 1 policy: `state` (`active` or `revoked`), `expiresAt`, a scrypt `password` hash or `null`, and `passwordOptional: true` only on a share without a password while Hub allows that |

A writer copies every file first, then the manifest, then the policy. The share stays unavailable until the policy exists. To revoke a share, overwrite its policy with `state: "revoked"`. The schemas live in `server/domains/public-share-export/types.ts`; use `hashPublicSharePassword()` to create a policy's password hash from a password of at least 16 characters.

## What a viewer sees

1. The viewer opens `https://<public-hostname>/s/<shareId>`.
2. A share without a password opens only when its policy has `passwordOptional: true`. Otherwise the reader returns `403` with a page saying the link needs a password set by its owner, serves no prototype content, and logs `password-not-set`. A reader from before this rule ignores `passwordOptional` and opens any share without a password, so links without one stay open until the new reader revision is ready after a Hub Update. For a password link, the reader asks for the password. After 5 attempts from one address within 10 minutes, that address must wait for the rest of the 10 minutes. The link keeps working, and other viewers are not affected. Each replica counts separately, so the limit grows with the number of replicas.
3. The reader sets a cookie for the Build's mount and redirects to the start page. A password link's cookie records when the password was entered and stops working 30 days later, or when the share expires if that comes first. Opening the link again does not extend it. Changing the password ends every existing password cookie at once; there is no way to end one viewer's cookie alone.
4. The prototype loads from its own mount, for example `/previews/github/901/1201/`. A request for the mount without its final slash, which routers with a base path can produce on reload, redirects to add the slash and keeps the query. The redirect depends only on the path, because the browser sends no share cookie there.
5. The address bar now shows the mount. That address works only in this browser, because only it holds the share cookie. A page opened from a copied mount address in a browser with no share cookie returns 404 with a page asking the viewer to use the share link, which starts with `https://<public-hostname>/s/`. The reader decides this from the path and the missing cookie alone, so the page names no share and confirms no Build. Assets keep a bare 404, and a browser holding an inactive link's cookie still sees "This shared prototype isn't available".

Only Builds compiled for their mount work. See [private prototype service](build-previews.md#private-prototype-service) for the base-path requirement.

## Checks on every request

Every page, asset and `HEAD` request passes these checks before the reader returns a file:

- The request uses HTTPS on the generated or custom hostname.
- The browser holds a cookie for an active, unexpired share whose mount matches the path. A password link's cookie must match its current password and be less than 30 days old. A link without a password accepts a cookie only while its policy allows that, so requiring passwords also ends earlier visits.
- The manifest lists the requested file. A directory path with a trailing slash uses its `index.html`; without the slash, the reader redirects to add it. Extensionless document navigations fall back to the root `index.html`; missing assets return 404.
- The stored file has the recorded size, is at most 100 MiB, and fits the process's 100 MiB file read allowance. Policy and manifest reads use a separate 40 MiB allowance, so a large file cannot block the checks it depends on. A download that makes no progress for 30 seconds is dropped and releases its allowance.
- The share is still active, and its password unchanged, after the file read.

The reader checks the newest 8 share cookies the browser sends; opening a link makes its cookie the newest. Each replica keeps a policy for up to 5 seconds from when it started reading it, so revocation reaches every replica within 5 seconds. Expiry is compared on every request. Bytes already sent cannot be recalled.

Responses send a strict content security policy, deny framing, send `X-Robots-Tag: noindex, nofollow, noarchive` and `Referrer-Policy: no-referrer` (`same-origin` on the password page, so its form keeps its origin), and set only the reader's own share cookies. Prototype files use the same content security policy as the [private prototype service](build-previews.md#shared-address-and-site): it allows WebAssembly compilation, `data:` and `blob:` URLs in `connect-src` for inlined `.wasm` files, and workers from `blob:` URLs. Files use `Cache-Control: private, no-cache` with a content-hash ETag, so browsers revalidate each file and the checks still run. The reader does not support byte ranges, service workers or framing.

## Runtime settings

The reader accepts only the settings below and the managed-identity variables Azure sets. It refuses to start when any other setting in a Replica, Hub, GitHub, Entra, Copilot, Azure, artifact storage, private preview or database family is present, or when a setting's name marks it as a secret, token, password, key or connection string. It therefore cannot receive Hub credentials or private storage coordinates by mistake. The Hub image's own fixed settings are allowed. Developer tokens such as `GH_TOKEN` also stop it, so for a local run, start it from `hub/` with only the settings it needs:

```sh
env -i PATH="$PATH" HOME="$HOME" \
  PUBLIC_SHARE_GENERATED_ORIGIN=https://share.example.net \
  PUBLIC_SHARE_TRUSTED_PROXY_HOPS=1 \
  PUBLIC_SHARE_STORAGE_PROVIDER=filesystem \
  PUBLIC_SHARE_STORAGE_DIRECTORY=/absolute/path/to/exports \
  npm run dev:public-share-reader
```

The reader listens on `127.0.0.1:3003` and answers only HTTPS requests for its configured host, so put a local TLS proxy that sets `X-Forwarded-Proto` in front of it.

| Setting | Value |
| --- | --- |
| `PUBLIC_SHARE_GENERATED_ORIGIN` | The reader's generated HTTPS origin, such as `https://reader.example.azurecontainerapps.io` |
| `PUBLIC_SHARE_CUSTOM_ORIGIN` | Optional custom-domain HTTPS origin, such as `https://share.example.net` |
| `PUBLIC_SHARE_TRUSTED_PROXY_HOPS` | Proxy hops in front of the reader, from 1 to 10 |
| `PUBLIC_SHARE_STORAGE_PROVIDER` | `azure`, or `filesystem` for local development |
| `PUBLIC_SHARE_STORAGE_ACCOUNT`, `PUBLIC_SHARE_STORAGE_CONTAINER` | Azure export storage account and container |
| `AZURE_CLIENT_ID` | Optional user-assigned managed identity client ID |
| `PUBLIC_SHARE_STORAGE_DIRECTORY` | Absolute trusted directory for `filesystem` |
| `PORT`, `HOST` | Defaults to `3003` and `127.0.0.1` |

## Access logs

The reader writes one JSON line per request to standard output, with `event: "request"`, the method, the status, a path class (`/s`, `mount`, `health` or `other`), the duration in milliseconds and, for a refused request, a reason such as `no-share-cookie`, `inactive`, `not-in-manifest`, `password-incorrect`, `throttled` or `host`. It never logs share, run or repository IDs, full paths, queries, cookies, IP addresses or user agents.

## Running the reader

Run `npm run start:public-share-reader` from the built image, or `npm run dev:public-share-reader` from source. Give the reader's own managed identity `Storage Blob Data Reader` on the export container only, conditioned to deny listing. Give it no access to Hub's database, Key Vault or private storage. Both origins must be exact HTTPS origins and must differ. Keep the generated origin after adding a custom domain so existing links keep working. Every generated `azurecontainerapps.io` hostname is the same site, so enable sharing only when Hub uses a custom domain, except in a non-production installation that explicitly accepts the shared-site override; see [public hostname](../../docs/adr/0003-public-sharing-export-reader.md#public-hostname).

The reader imports only its own modules, Hub's dependency-free start-page and private-preview address rules, Node built-ins, Express, zod and the Azure SDK. A test in `server/scripts/start-public-share-reader/` enforces this boundary.
