# Build share links

Public share links open one successful, immutable Build without sign-in. They do not grant access to repository pages, Build history, reviews, or Hub navigation.

## Local mode

Public sharing is disabled by default. The local developer is a Hub administrator and can enable it from **Public sharing** at `/settings/sharing`. The API checks the live administrator session again before changing the setting.

Local mode does not require a GitHub App. Its policy and links are separate from hosted sharing.

## Hosted opt-in

Hosted public sharing is off by default. It requires GitHub sign-in and a fresh GitHub repository-permission lookup. Legacy links also require configured Build storage and an isolated preview origin; to opt in to them, set `HUB_HOSTED_PUBLIC_SHARING_ENABLED=true` on every API instance before starting them. [Public share exports](#public-share-exports) are the newer opt-in and don't need the preview origin. To turn sharing off, restart the API instances with `HUB_HOSTED_PUBLIC_SHARING_ENABLED` and `HUB_PUBLIC_SHARE_ENABLED` unset or set to `false`. While either is `true`, the hosted policy stays on. A hosted deployment has no browser switch: a live Hub administrator session alone is not fresh authorization to make this change.

Everyone who can view a prototype can open its **Share links** page for the [internal link](#internal-and-external-links). Public links on that page need a GitHub session and current GitHub **write** access to the repository, which maintain and admin include:

- **Create, list and change passwords:** write access. Ownerless imported prototypes are shareable by anyone with write access, and neither prototype ownership nor Build authorship is required.
- **Revoke:** write access revokes any link. A user with less access, but still at least read, can revoke only the links they created, through the revoke API.

Users with read or triage access see only the internal link and an explanation; the public-link API refuses them. A Hub administrator role or an Entra session doesn't substitute for GitHub write access. The API rechecks permission for each list, create, password change and revoke request. The browser lists only active hosted links, plus export links whose revocation is still finishing.

An explicit `none` result for the expected GitHub identity, observed while checking sharing, review, or Inbox access, permanently revokes only that creator's links in that repository. The change invalidates earlier sharing approvals; export recovery propagates the revocation to copied Builds. Confirmed GitHub App disconnection revokes all hosted links for the affected repositories. Unavailable or ambiguous evidence denies access without revoking links. Public visits do not call GitHub, and some webhook events narrow signed-in access without proving a creator lost all access. Sharing does not promise immediate detection of creator access loss.

## Public share exports

Public share exports are the newer hosted backend from [ADR 0003](../../docs/adr/0003-public-sharing-export-reader.md). Hub copies each shared Build into a separate public export storage, and the isolated [public share reader](public-share-reader.md) serves it at `https://<public-origin>/s/<shareId>`. Hub and the reader have no API between them. Hub writes, revokes and deletes exports with its own managed identity, which needs create, overwrite, read, list and delete on the export container only.

Exports are off by default. Turn them on with these settings on every Hub API and worker process:

| Setting | Value |
| --- | --- |
| `HUB_PUBLIC_SHARE_ENABLED` | `true` to opt in. `false` turns exports off; see [turning exports off](#turning-exports-off). |
| `HUB_PUBLIC_SHARE_ORIGIN` | The reader's exact HTTPS origin for new links: its custom domain when one is configured, otherwise its generated hostname |
| `HUB_PUBLIC_SHARE_STORAGE_ACCOUNT`, `HUB_PUBLIC_SHARE_STORAGE_CONTAINER` | The export storage account and container. Hub uses its existing managed identity, selected by `AZURE_CLIENT_ID` when set. |
| `HUB_PUBLIC_SHARE_ALLOW_SHARED_SITE` | `true` only in a non-production installation that accepts the shared-site trade-off below |

With exports on, Hub refuses to start with a partial configuration, without artifact storage, or with local developer sign-in. It also refuses any of these settings without an explicit `HUB_PUBLIC_SHARE_ENABLED`. Exports need GitHub sign-in and repository permissions, but not the legacy Build preview origin.

Hub also refuses to start while its own hostname is a generated `azurecontainerapps.io` hostname, or is on the same site as `HUB_PUBLIC_SHARE_ORIGIN` by the Public Suffix List. Every generated Container Apps hostname is one site, including the reader's generated hostname, which keeps working after a custom domain is added. So shared prototypes would be same-site with Hub. `HUB_PUBLIC_SHARE_ALLOW_SHARED_SITE=true` accepts that in a non-production installation, such as Staging, and Hub logs a warning at startup. Never set it in Production. Hub never accepts its own hostname as the public origin.

### Creating an export link

While exports are on, every new hosted link is an export. The **Share links** page, permissions and audit records are the same as for other hosted links.

- Only a successful Build that Hub's [private prototype service](build-previews.md#private-prototype-service) already serves can be exported, because its files were built for, and verified against, that service's mount. The **Version** list excludes other Builds. The worker checks eligibility again before it copies anything.
- A link needs a password unless a Hub administrator [allows links without one](#password-requirement). The form fills in a 20-character password generated in the browser from letters and digits without look-alikes, about 116 bits of entropy, with **Copy**, **Generate a new password** and show or hide controls. A typed password needs at least 16 characters and at most 256 bytes; Hub and its API enforce both limits. Hub can't show a password again after saving it, so copy it before creating the link and send it separately from the link. After a link or password is saved, the form fills in a new password for the next one.
- Hub saves only a scrypt hash and writes that hash to the export. It never stores, logs or exports the plaintext. The link's **Change password** control replaces the password with a new generated or typed one, which ends existing password sessions. **Remove password** is offered only while passwords are optional.
- The create and change controls warn that a public link opens for anyone with the link and password, including people outside the company, and that the prototype must comply with the company's guidance and data policies before it is shared.
- The expiry deadline is fixed at creation and can never be extended. To give more time, create a new link.
- After the link opens, the address bar shows the Build's mount, which works only in that browser. The page reminds users to share the `/s/` link instead, and the reader asks anyone who opens a copied mount address elsewhere to use the share link.

### Export states

Each export link records its state in Hub. The page shows it next to the link, and reloads every 5 seconds while any link is pending, updating or revoking.

| State | Meaning |
| --- | --- |
| Pending | The on-demand worker is copying the Build. The link doesn't work yet. |
| Ready | `policy.json` is written and the link works. |
| Needs a password | Passwords are required and the link has none, such as a link created before passwords were required. The reader shows "This link needs a password" and serves no prototype content. The link's **Add password** control opens so its owner can add one. |
| Updating | A password, deadline or password-requirement change is saved but not yet written to the export. Until it is, the link keeps its previous policy, so the page doesn't show it as password protected. |
| Failed | The copy couldn't finish. Delete the link and create a new one. |
| Revoking | The link is revoked in Hub, but its revoked policy isn't confirmed yet. |

The worker reads the Build's stored `dist/` files, never responses with the preview bridge injected, and checks them against the digest recorded at import. It writes each file as `files/<sha256>` with a create-only write, then `manifest.json`, then `policy.json` last, so a viewer never sees a partial copy. A retry finishes an interrupted copy; an existing object with different bytes fails the export. Two links to one Build are two independent copies.

### Password requirement

Public links need a password by default, including links that existed before this requirement. On a Hub with exports on, a Hub administrator can choose **Allow links without a password** or **Require passwords** under **Public link passwords** at `/settings/sharing`, after confirming the deployment-wide change. The hosted deployment still controls whether public sharing is on; the page shows that state without a switch. The API checks the live administrator session again, and the change is recorded in the security audit as `public_sharing.password_requirement.changed` with the new requirement.

| Requirement | Effect |
| --- | --- |
| Required (default) | Creating an export link without a password fails with `422` and `code: "share_link_password_required"`; a password shorter than 16 characters fails with `code: "share_link_password_invalid"`. A password can be changed but not removed. The reader refuses every link without a password. |
| Optional | The form still fills in a generated password, but it can be cleared. **Remove password** is available, with a note that anyone with the link can then open it, and the reader serves links without a password. A replacement password can't be blank, and the 16-character minimum still applies to any password that is set. |

Hub keeps every link's data when the requirement changes. In the same transaction, it rechecks the administrator's live session, locks the setting, and advances the policy revision of each live export link without a password. It then rewrites those policies during the request, and the worker retries any write that fails: `policy.json` includes `passwordOptional: true` only while links without a password are allowed. Requiring passwords therefore stops those links within about 5 seconds of their policy being written, including for browsers that already opened them, and allowing them again reopens them. A link whose policy isn't written yet shows **Updating**.

**Known limitation:** during a Hub Update, the previous reader keeps serving until its new revision is ready. A reader from before this requirement still opens links without a password during that window. The installer reports when the reader revision isn't ready yet; check that it is ready before relying on the requirement.

The Share links API reports `passwordRequired` for export links, and the [Canvas API](prototype-canvas.md#share-links) reports `shareLinkPasswordRequirement`.

### Revocation, retries and cleanup

Revoking an export link overwrites its `policy.json` with `revoked` during the request. If that write fails, the link shows **Revoking** and the worker retries. The reader keeps a policy for at most 5 seconds, so a confirmed revocation takes effect within 5 seconds.

Every policy change, including a revocation, failure, password change, password-requirement change or shortened deadline, advances a revision on the link, and `policy.json` records the revision and state it was written from. A writer replaces the policy only while it is still the version the writer read and ordered before the writer's own, using storage-side conditional writes. A later revision comes after an earlier one, and at the same revision a revoked policy comes after an active one. A slow writer therefore can never replace a newer policy. Revocations and failures are never undone, so they always win. A write that lands but isn't recorded in Hub leaves the link's written revision behind, and recovery confirms it later. A failed export, including one that timed out while its worker was publishing, gets a revoked policy.

Scheduled work keeps storage in step with Hub's records:

- Every minute, recovery enqueues up to 100 links whose storage doesn't hold their saved policy, such as an export whose enqueue failed, whose retries ran out, or whose deadline was shortened, even into the past. Revocations and failures go first; within each group, the links attempted least recently go first, so links that keep failing can't block the rest. It also revokes export links whose prototype branch was deleted or became the default branch, whose prototype became a replica, or whose repository was removed, and moves every link revoked outside a revoke request, such as by disabling the hosted policy or losing repository access, to **Revoking** so its revoked policy is written. These links therefore stop within about a minute. An export still pending an hour after creation, or past its deadline, fails.
- Every 15 minutes, cleanup works for up to 10 minutes through links revoked, failed or expired more than an hour earlier. For each, it deletes `policy.json` first, so the link stops, then lists the share's prefix, deletes everything under it, and records the deletion only when a final listing is empty. Recording it also completes a revocation that was never confirmed, and cleanup then deletes `policy.json` once more in case a late writer recreated it. Listing rather than reading the manifest also removes an interrupted or conflicting copy. A link that can't be cleaned is retried on the next run without blocking later links. Copied files are therefore deleted within a few hours, well inside 24 hours, while the scheduled worker and storage are healthy. The Hub record stays for history.

These jobs need the export settings on the worker processes.

### Turning exports off

Set `HUB_PUBLIC_SHARE_ENABLED=false` and keep `HUB_PUBLIC_SHARE_STORAGE_ACCOUNT` and `HUB_PUBLIC_SHARE_STORAGE_CONTAINER`, with no other `HUB_PUBLIC_SHARE_*` setting. This is drain mode:

- Hub creates no export links and shows public sharing as off.
- API startup permanently revokes every export link, even while legacy hosted sharing stays on.
- Workers keep writing revoked and changed policies and deleting copied files, but never copy a Build.

Any other combination with `HUB_PUBLIC_SHARE_ENABLED=false` stops startup. Without the storage settings, Hub writes nothing to export storage, so revocations reach the reader only after the settings return. To stop every public link at once, remove the reader.

### Legacy links

Links created before exports were turned on stay on the legacy backend. Hub doesn't copy, convert or redirect them, and the reader never serves them. They keep working through the legacy Build preview origin while that origin is configured and the hosted policy is on. The hosted policy stays on while either `HUB_HOSTED_PUBLIC_SHARING_ENABLED` or `HUB_PUBLIC_SHARE_ENABLED` is `true`.

## Permanent revocation

Disabling a policy advances its revision and permanently revokes its links in one database transaction. Public pages, pending preview grants, existing public preview cookies, files, browser routes, and Controls stop working when they next check the saved link. Enabling sharing later permits new links only.

Creation verifies the policy again before saving. Hosted creation also checks that no confirmed access change invalidated the earlier GitHub lookup. A disable and re-enable cycle cannot authorize a request that began under the earlier policy. Bytes already returned cannot be recalled.

## Internal and external links

After a link is copied, its copy button shows a checkmark and announces **Copied**. If copying fails, the copy icon stays visible and an error appears beside the link.

When creating an external link in Hub or the canvas, use **Version** to choose a shareable Build from the prototype's branch. The newest shareable Build is selected by default. The version you pick does not change the internal link or existing external links.

The **Share links** page and the canvas **Share** panel group two kinds of link. The internal link opens the Hub prototype page without a Build number, so it always shows the latest successful Build. People who need an older Build can copy its exact link from History. The internal link opens only for people who can sign in to this Hub and see the repository, and they can view and comment. **Full screen preview** is on by default and adds `view=minimized`, which opens the preview without Hub's interface. Hub remembers the choice in the browser and also applies it to the copy-link buttons in History. The canvas keeps its own choice in the extension's preference store. **Include current option settings** adds the values set in the Options panel to the internal link and to Hub-served external links; public export links don't include them. History keeps the current option settings on its Build, copy, and page links. The internal link stays available when public sharing is disabled or the viewer can't manage public links; Hub then loads the prototype under its normal visibility rules and explains why public links aren't shown. This includes Builds that play inline through the private prototype service, which also open in full screen. External links are the public links described below; viewers can't see or add comments.

## Link lifecycle

An authorized user can manage links from a prototype's **Share links** page. Only successful Builds with a saved `dist/index.html` artifact are available. Each link:

- uses a random UUID that reveals no repository or Build identity;
- remains pinned to the selected Build when newer Builds arrive;
- stores a trimmed label of at most 100 UTF-8 bytes;
- expires after an allowed lifetime;
- retains a revocation tombstone so it cannot return.

The default maximum lifetime is seven days. Set `HUB_SHARE_LINK_MAX_DAYS` to `1`, `7`, or `30` before startup to change the allowed choices. Invalid values stop startup. Startup permanently shortens saved deadlines that exceed the configured maximum, measured from the original creation time; a later increase never extends them.

Expired, revoked, disabled, or unavailable hosted links return not found. Local mode keeps its expired, revoked, and disabled presentation states and lists inactive rows while sharing is enabled.

## Public preview boundary

`GET /api/shared/:shareId` requires no Hub session. An active response contains only the saved label, prototype display name, Build number, expiration, Controls identity, and a preview authorization URL. It never includes repository identifiers, navigation, comments, screenshots, users, or Hub-session data.

The authorization URL redirects to the existing Build-specific preview origin. A two-minute encrypted public grant is bound to the share link and Build. The preview origin exchanges it for a separate `__Host-replica_share_preview` cookie, limited to eight hours or the link deadline, whichever comes first. The authenticated `__Host-replica_preview` cookie is not accepted as public authorization, and the public cookie does not authorize signed-in Hub routes.

Public previews reuse the same artifact lookup, path validation, content types, SPA fallback, security headers, HTML bridge injection, and Controls runtime as signed-in previews. The serving path rechecks the share link and deployment setting for every request and after artifact storage returns, so revocation, expiration, disablement, Build removal, and artifact unavailability stop later responses without a second file-serving implementation.

## Not included

This flow does not add GitHub account monitoring, notifications, or new deployment infrastructure. The canvas extension manages links through the [Canvas share-link routes](prototype-canvas.md#share-links), under these same rules. Publishing a Build can expose sensitive content included in its files; check the Build itself before creating a public link.
