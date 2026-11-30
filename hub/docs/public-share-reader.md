# Public share reader

The public share reader lets anyone with a share link open one exported Build without signing in. It reads exported files from a separate public export storage and never contacts Hub. Hub does not write exports or give out reader links yet; [ADR 0003](../../docs/adr/0003-public-sharing-export-reader.md) describes the planned integration and its accepted policies. Existing [Build share links](share-links.md) are unchanged.

## Export contract

Hub will write each share as a self-contained copy. The reader only reads these objects by exact name and never lists storage.

| Object | Contents |
| --- | --- |
| `shares/<shareId>/files/<sha256>` | One served `dist/` file, named by the SHA-256 of its bytes |
| `shares/<shareId>/manifest.json` | Version 1 index: `shareId`, the Build's `mount`, start page `entry`, and each package path's `sha256` and `size` |
| `shares/<shareId>/policy.json` | Version 1 policy: `state` (`active` or `revoked`), `expiresAt`, and an optional scrypt `password` hash |

A writer copies every file first, then the manifest, then the policy. The share stays unavailable until the policy exists. To revoke a share, overwrite its policy with `state: "revoked"`. The schemas live in `server/domains/public-share-export/types.ts`; use `hashPublicSharePassword()` to create a policy's password hash from a password of at least 8 characters.

## What a viewer sees

1. The viewer opens `https://<public-hostname>/s/<shareId>`.
2. For a password link, the reader asks for the password. After 10 wrong attempts from one address within 10 minutes, that address must wait. Other viewers are not affected.
3. The reader sets a cookie for the Build's mount and redirects to the start page.
4. The prototype loads from its own mount, for example `/previews/github/901/1201/`.

Only Builds compiled for their mount work. See [private prototype service](build-previews.md#private-prototype-service) for the base-path requirement.

## Checks on every request

Every page, asset and `HEAD` request passes these checks before the reader returns a file:

- The request uses HTTPS on the generated or custom hostname.
- The browser holds a cookie for an active, unexpired share whose mount matches the path. A password link's cookie must match its current password.
- The manifest lists the requested file. Directory paths use their `index.html`; extensionless document navigations fall back to the root `index.html`; missing assets return 404.
- The stored file has the recorded size, is at most 100 MiB, and fits the process's 100 MiB file read allowance. Policy and manifest reads use a separate 24 MiB allowance, so a large file cannot block the checks it depends on.
- The share is still active, and its password unchanged, after the file read.

The reader checks the newest 8 share cookies the browser sends; opening a link makes its cookie the newest. Each replica keeps a policy for up to 5 seconds from when it started reading it, so revocation reaches every replica within 5 seconds. Expiry is compared on every request. Bytes already sent cannot be recalled.

Responses send a strict content security policy, deny framing, send `X-Robots-Tag: noindex, nofollow, noarchive` and `Referrer-Policy: no-referrer`, and set only the reader's own share cookies. Files use `Cache-Control: private, no-cache` with a content-hash ETag, so browsers revalidate each file and the checks still run. The reader does not support byte ranges, service workers or framing.

## Runtime settings

The reader refuses to start when any `HUB_*`, `ARTIFACT_STORAGE_*`, `AZURE_STORAGE_*`, `DATABASE_URL` or `TEST_DATABASE_URL` setting is present, so it cannot receive Hub credentials or private storage coordinates by mistake.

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

Run `npm run start:public-share-reader` from the built image, or `npm run dev:public-share-reader` from source. Give the reader's own managed identity `Storage Blob Data Reader` on the export container only, conditioned to deny listing. Give it no access to Hub's database, Key Vault or private storage. Both origins must be exact HTTPS origins and must differ. Keep the generated origin after adding a custom domain so existing links keep working. Every generated `azurecontainerapps.io` hostname is the same site, so enable sharing only when Hub uses a custom domain, except in a non-production installation that explicitly accepts the shared-site override; see [public hostname](../../docs/adr/0003-public-sharing-export-reader.md#public-hostname).

The reader imports only its own modules, Node built-ins, Express, zod and the Azure SDK. A test in `server/scripts/start-public-share-reader/` enforces this boundary.
