# Authentication and Hub sessions

Hub exposes same-request GitHub and Microsoft Entra sign-in flows. An installation may configure either or both providers. The provider proof remains internal; each callback immediately rereads authoritative records, applies current provider evidence, decides admission, and issues a Hub session when access is allowed. Hub never falls back from one provider to another.

## Proof flow

The start primitive selects the configured provider revision, snapshots the global session revocation revision, creates opaque state, browser binding, PKCE verifier, and nonce, and persists one short-lived authorization attempt. PostgreSQL owns attempt creation, expiry, locking, and one-use consumption time. The stored attempt contains digests plus encrypted verifier and nonce state, not raw state, browser binding, or provider tokens.

On HTTPS, Hub uses the host-only `__Host-hub_auth_browser` cookie for the browser binding. Restart a sign-in or sensitive authorization that was already in progress when upgrading from a release that used `hub_auth_browser` on HTTPS. HTTP loopback development still uses `hub_auth_browser`.

GitHub and Entra adapters are defined in code, not discovered from database records. Startup validates every complete adapter before one serializable transaction creates, selects, enables, or disables provider revisions. Operators do not seed provider rows. Failed validation or reconciliation leaves every current provider selection unchanged. An incomplete GitHub App configuration disables GitHub until repaired; a complete but invalid configuration fails startup. Removing or disabling a previously selected provider disables its authority and advances the global session revocation revision. Re-enabling it requires the next consecutive provider revision, even when its validated configuration is otherwise unchanged, so previous-version replicas also reject pre-removal attempts.

Increment `GITHUB_PROVIDER_REVISION` for every GitHub App configuration or credential change, and before re-enabling a disabled provider. The digest covers public settings, not secret values. Keep the revision unchanged for an ordinary restart with the same validated enabled provider settings.

The completion primitive consumes the browser-bound attempt before provider work, confirms that the selected provider revision and digest match the local validated adapter, and requires the attempt's global revocation revision to remain current before and after the provider exchange. It then validates provider evidence. External identity resolution runs in a serializable transaction that locks the provider, global revocation state, and consumed attempt in admission order before creating identity records. GitHub's numeric user ID is its immutable subject. Entra uses canonical issuer plus `sub`; signed tenant `oid` is assignment provenance. Profile and presentation data are outside this foundation.

Completion returns a minimal provider-neutral proof value in memory containing only the consumed authorization attempt ID and resolved external identity ID. This value is internal-only, is not a session or authority, and is never reconstructed from browser request data.

The callback passes that value directly to admission in the same process. Entra completion passes current app-role evidence and the signed token issue time beside the minimal proof, not inside it. Admission rereads the immutable external identity and locks the consumed attempt, selected provider revision, global session revocation state, provider-evidence order, membership, and active assignments before changing authority or creating a session. Older evidence is denied before authority mutation or session issuance. Evidence with the same issue time is accepted only when it strictly reduces authority; identical evidence, conflicting evidence, and authority increases are denied, including after assignment revocation or supersession. A GitHub bootstrap enrollment may still use its independent administrator authority when its repository evidence is older; Hub discards that evidence instead of changing the newer grants.

## Admission

GitHub sign-in may create an active membership and provider-owned member assignment when the user can read a repository in the configured App installation. Entra may create an active membership and provider-owned assignment from exact `Hub.User` or `Hub.Administrator` evidence. `Hub.Administrator` wins when both values are present. Suspended and removed memberships remain denied.

One provider assignment is active for an external identity. Hub persists the newest signed evidence marker independently from assignment lifecycle so stale callbacks cannot recreate revoked or downgraded authority. When revocation leaves no authority, the ordering marker, transition, session termination, and denial audit commit together without a new session. Bootstrap assignments remain separate, and provider evidence never rewrites Hub-owned provenance. See [Microsoft Entra OIDC](entra-oidc.md#app-roles-and-membership) for the assignment-version triggers, when role changes become observable, when bootstrap authority may still admit the user, and how long sessions can remain valid.

The administrator enrollment start requires `HUB_BOOTSTRAP_SECRET` before OAuth begins. The configured secret must contain at least 32 characters and is compared in constant time. The secret authorizes each browser-bound, one-use authorization attempt; it is not stored, audited, logged, or globally consumed.

A started enrollment stores only a digest of the configured bootstrap secret. Rotating the secret automatically invalidates enrollment attempts that have not completed, while normal sign-in attempts remain unaffected.

A successful enrollment creates or restores an active administrator assignment owned by the verified external identity. The same secret can enroll another administrator or restore a previous administrator, including when another administrator still exists. Repository permissions do not prevent administrator enrollment.

Membership lifecycle and assignment provenance are separate. The schema supports active, suspended, and removed memberships, bootstrap-owned administrators, administrator-managed designations, and Entra-owned member or administrator assignment versions. Hub does not provide generic manual assignment administration.

Membership ownership and creation history are immutable. Bootstrap enrollment writes a separate membership-created or membership-restored audit whenever it changes membership lifecycle; an already active membership creates no duplicate lifecycle audit.

## GitHub repository access

GitHub sign-in lists the installation's repositories that the user can read and the current permission level GitHub reports for each one. Hub records that evidence as repository access grants for the membership in the admission transaction. Read, triage, write, maintain, and admin remain distinct; only GitHub admin permission supplies repository-administrator authority. A Hub administrator assignment does not supply repository authority. A non-administrator who can read none is denied without a new session and sees `/signed-in/no-access`, with retry, account-switching, and guidance for requesting access. A revoked GitHub session can reach the same page; ordinary expiry is not labeled as an access denial. Hub administrators are admitted without repository access so they can repair deployment setup, but they cannot use repository management operations without current repository authority.

Grants are durable cached GitHub evidence, refreshed at each GitHub sign-in. GitHub member sessions see only granted repositories in the connected product pages and APIs; inaccessible repository IDs return 404. Scope follows the session's authenticated provider, not the user profile's display provider. Sessions without a known provider are scoped conservatively. Administrator sessions and Entra member sessions see every connected repository, but Learnings administration still requires a current admin-level grant, an active membership, an enabled selected GitHub provider, and an active ID-backed repository. Hub never stores the GitHub user token. After reading the user and repository access, the callback asks GitHub to revoke it. Revocation is best-effort: if GitHub rejects the request or cannot be reached, sign-in still completes, Hub logs a warning without the token, and the token stays valid until GitHub expires it.

The access-level migration backfills existing grants as read-only. This intentionally grants no repository administration during upgrade. A user must sign in with GitHub again before Hub can record current admin permission. Repository-management transactions lock the provider, global revocation state when relevant, membership, session, repository, and grant rows in that order. Long-running package mutations hold a shared repository-authority advisory lock while current authority is checked and the command runs. Decisions also hold a separate shared session-authority lock; runs do not, so sign-out and global revocation do not wait for long run work. Repository permission changes take the exclusive repository lock, session-ending changes take the exclusive session lock, and provider evidence changes that can do both acquire both in repository-then-session order. User-facing contention waits only for a bounded interval and returns retryable feedback without changing authority. Learning runs release the repository lock during labeling, then reacquire it and recheck authority before consolidation; see [Learning foundation](learning-foundation.md#command-boundary).

Hosted prototype listings and repository audit check the current GitHub user's permission directly with an installation credential restricted to the repository's immutable GitHub ID. Listing management, prototype deletion, and manual registration require Write, Maintain, or Admin. Registration also verifies that the exact branch still exists. Repository audit requires Admin and lists only that repository's records at `/settings/audit?scope=repository&repositoryId=:uuid`. Neither a Hub administrator assignment nor an Entra app role supplies this GitHub authority.

When GitHub repository scoping first becomes active, Hub ends existing GitHub member sessions once so those members can sign in again and load their grants. Effective administrators and sessions authenticated through other providers stay signed in. The activation and session audit records commit with provider reconciliation; later repository syncs do not repeat the sign-out.

Administrators can sync the installation's repositories by testing the connection from `/settings/github/setup`. A scheduled worker also reconciles the installation list every 15 minutes. Sync adds or restores ID-backed repositories and marks missing ID-backed repositories disconnected; it never deletes prototypes, Builds, or reviews. Once GitHub repository scoping is active, repositories without a recorded GitHub ID stay hidden even if GitHub is later disabled, including before the first sync. These legacy rows and their prototype, Build, and review history remain unchanged and are not linked to a GitHub repository. Hub creates separate ID-backed rows even when their names match: names alone cannot prove identity after a rename or reuse. Legacy history remains hidden until a separately verified association is available; this version does not provide a re-link tool. A failed or incomplete listing changes nothing. Both installation and user listings support at most 2,000 repositories; larger or inconsistent responses fail instead of applying partial access.

Learning work authorized before scoping activates may still finish in the legacy repository's hidden private store. It is not linked to an ID-backed repository; see [Learning foundation](learning-foundation.md#private-storage) for details.

With `GITHUB_WEBHOOK_SECRET` set, `POST /api/github/webhooks` accepts signed deliveries for Hub's installation only and ignores the rest:

| Event                       | Action                    | Hub response                                                   |
| --------------------------- | ------------------------- | -------------------------------------------------------------- |
| `installation`              | `deleted`, `suspend`      | Disconnects every repository and removes its grants.           |
| `installation`              | `unsuspend`               | Syncs repositories.                                            |
| `installation_repositories` | `added`                   | Syncs repositories.                                            |
| `installation_repositories` | `removed`                 | Disconnects the removed repositories and removes their grants. |
| `repository`                | `deleted`                 | Disconnects the repository and removes its grants.             |
| `repository`                | `transferred`             | Disconnects the repository, removes its grants, then reloads installation access and its current name. |
| `repository`                | `publicized`, `privatized` | Invalidates the repository's cached grants and reloads installation access. |
| `member`                    | `removed`                 | Removes the user's grant for that repository.                  |
| `organization`              | `member_removed`          | Removes all of the user's grants.                              |
| `membership`                | `removed` from a team     | Invalidates all of the user's cached grants.                   |
| `team`                      | `removed_from_repository` | Invalidates every cached grant for that repository.            |
| `team`                      | `edited` permission       | Invalidates every cached grant for that repository.            |
| `team`                      | `deleted`                 | Invalidates every cached GitHub grant.                         |

The `organization`, `membership`, and `team` events require the App's Organization Members read permission. Enable and subscribe the App webhook to those events; an existing installation also needs the organization owner's approval of any permission update. The setup page lists every required permission and event. GitHub delivers events available to the installed App and its selected repositories; personal installations do not have organization teams. Hub does not rely on team deletion producing separate events for every affected user or repository.

Repository creation, rename, default-branch edits, archiving, and unarchiving reload the installation's repository list from GitHub rather than trusting payload metadata. An `installation_target.renamed` event reloads repository names after an account rename. Stable GitHub repository IDs preserve existing prototypes, Builds, and reviews. Transfers and visibility changes invalidate cached user access before reloading the installation; users sign in again to restore effective permissions. If that reload fails, access stays revoked and redelivery retries the reload.

Each API process combines webhook refreshes received during one repository reload into a follow-up reload. Repository metadata and account rename deliveries are complete only after their reload succeeds. Separate API processes and scheduled reconciliation do not share this coalescing.

Team events do not identify every affected access path, and Hub does not retain the user token or the team that supplied a grant. Removing one team path therefore invalidates cached grants rather than asserting that direct or other team access is gone. For a team membership removal, Hub invalidates all of that user's cached grants. For a team-to-repository removal or repository permission edit, Hub invalidates that repository's grants for every GitHub user with a cached grant, including users with independent access. If a membership event has no member or a team-to-repository event has no repository or repository ID, Hub invalidates all cached GitHub grants, as it does for a team deletion. These events do not disconnect repositories or delete their prototypes, Builds, or reviews. The next GitHub sign-in refreshes effective access, including direct and other team paths. Events that add team access do not grant access in Hub; users must sign in with GitHub to load it.

When removing grants leaves a membership with none, Hub revokes its GitHub provider-owned assignment, ends its open sessions from all providers, and audits each termination in the same transaction. Independent Entra and administrator assignments are retained; users can sign in through their remaining authority. This means a team deletion or an event missing its target can sign out many unaffected users. Affected users who still have another cached repository keep their sessions but must sign in again to restore invalidated grants.

Hub retains the delivery ID, event name, and a digest of the body for each processed grant-removing event, not the webhook payload. The receipt and access changes commit together. Redelivery with the same ID, event, and body does not repeat the revocation, even after a later sign-in; reuse for a different event or body fails. Transfers and visibility changes mark the receipt complete only after the repository reload succeeds, so recovery can retry a failed reload without revoking access again. Repository metadata and account rename events record a receipt after their reload succeeds. These receipts are retained with the database to prevent old redeliveries from invalidating refreshed access. GitHub signs the body, not the delivery ID or event headers, so protect webhook traffic and payloads; a copied signed body with a new ID is not detected as a duplicate, and an altered event header may change how Hub handles it.

GitHub may deliver events out of order or several minutes late. A removal first delivered after a newer sign-in still invalidates affected refreshed grants; users must sign in again to reload them.

GitHub considers a delivery failed if Hub takes longer than 10 seconds to respond and does not automatically redeliver failed deliveries. Recognized removal actions with invalid required fields fail without recording a receipt. A scheduled job [requests redelivery](github-actions-builds.md#recovery) of failed installation, access, and workflow deliveries from the past three days, at most 12 times each. Monitor App webhook deliveries and [redeliver](https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/redelivering-webhooks) any that still fail after resolving their cause. A timed-out transaction may still have committed; the delivery receipt makes a same-ID retry safe. Until a missed event is processed, a GitHub session can retain stale access. The scheduled reconciliation job reconciles the installation's repository list, not individual user permissions. Access changes that do not produce a handled removal event, including nested-team changes if GitHub does not deliver one of those events, take effect at the user's next sign-in or session expiry.

Repository access updates use a database fence and the selected provider revision to reject stale sign-ins, webhook events, and installation snapshots. Older Hub binaries do not enforce this fence. Stop all old API and worker processes before running the migration and starting this version; do not use a rolling upgrade.

### Recover GitHub-only setup

The setup page requires the database, `HUB_APPLICATION_ORIGIN`, `HUB_AUTHENTICATION_ENCRYPTION_KEY`, and `HUB_BOOTSTRAP_SECRET` before it can load. Before the first effective administrator exists, the bootstrap secret grants setup access. Afterward, setup requires an administrator session; the bootstrap secret alone does not unlock it.

If incomplete settings disable GitHub on a Hub whose only administrator signs in with GitHub, that administrator cannot reach setup. Repair the settings out of band in the deployment configuration, increase `GITHUB_PROVIDER_REVISION` to the next revision if the provider was disabled, and run a serialized release. Preserve the existing shared authentication secrets and data. A configured Entra administrator can instead sign in through Entra while GitHub is disabled.

## Administrator management authority

An effective administrator may designate one to 50 existing active Hub memberships as administrators. Hub records each designation as a separate `HUB_ADMINISTRATOR` assignment, without changing bootstrap or authentication-provider assignments. Revocation ends only the active administrator-managed assignment, so another active source can continue to provide administrator authority.

The domain accepts membership UUIDs, rereads provider and actor authority inside a serializable transaction, and rejects missing or inactive targets, targets without an external identity, repeated role changes, and removal of the final effective administrator. Bulk designation, assignment changes, target-session termination, and their success audits commit atomically. Self-removal is allowed when another effective administrator remains. Terminal denials and failures are audited only after the rejected transaction rolls back.

Effective administrator listing, counting, admission, and session restoration include active administrator-managed assignments. Authentication-provider assignments count only while their provider revision remains selected and enabled.

Administrator role changes use the provider recorded on the current Hub session. A five-minute sensitive authorization binds that live session, its external identity, the exact operation, and the ordered target membership UUIDs to one normal authorization attempt. GitHub and Entra reuse the existing state, browser binding, PKCE, nonce, provider revision, callback, and rate-limit machinery. Entra requires a new provider login; GitHub repeats its user authorization flow. Hub does not fall back to another configured provider.

The callback must receive the original Hub session cookie and prove the same external identity. It applies fresh provider assignment evidence before checking effective administrator authority. When that evidence changes an assignment but the active membership retains administrator authority, Hub preserves only the initiating session and ends the other affected sessions. It still rereads the session, provider selection, global revocation revision, membership lifecycle, and effective administrator authority before marking the authorization verified; preservation never restores an ended or expired session. Continuing rereads and locks the server-owned authorization, requires an exact operation and target match, consumes it once, and runs the administrator mutation in the same serializable transaction. Expired, cancelled, reused, stale-role, and final-administrator cases return explicit conflicts. Browser timestamps and submitted operation details never establish freshness or authority.

## Browser session

Hub creates a fresh opaque session value only after admission succeeds. The browser receives it in an `HttpOnly`, `SameSite=Lax` cookie with a bounded lifetime. On HTTPS, the sign-in callback must arrive at the configured Hub host over HTTPS. It sets `__Host-hub_session` with `Secure`, `Path=/`, and no `Domain`, so the browser confines the cookie to that host. HTTP loopback development still uses `hub_session`. The database stores only the session value's SHA-256 digest.

When the browser presents an earlier Hub session, the callback ends it the same way sign-out does, in its own transaction after admission, before replacing the cookie:

- Hub records which new session replaced the earlier one. Sessions linked this way form a replacement family.
- Each sign-in ends every other session in the presented session's family. Callbacks that finish late or out of order leave at most one session active, and the browser may need to sign in again.
- On HTTPS only the host-only `__Host-hub_session` cookie joins a family. A sibling host could set the legacy `hub_session` cookie, so the callback ends that session without linking it.
- If ending the earlier session is briefly blocked, the callback returns a retryable error and keeps the earlier cookie. Hub ends the new session, which the browser never receives.
- A denied sign-in leaves the earlier session unchanged.

If ingress terminates TLS, preserve the public Hub `Host` and configure the [trusted proxy chain](deployment.md#image-and-runtime) so Hub recognizes the original HTTPS connection. Hub refuses to start with HTTPS sign-in enabled and no trusted proxy hops. Verify a fresh provider sign-in after updating Hub; `/api/ready` does not exercise the callback.

On HTTPS, Hub reads only the protected cookie, including for realtime connections. Another host on Hub's site can set the unprefixed `hub_session` name, so a browser that still has only that older cookie must sign in again. On HTTP, Hub reads only `hub_session`. A fresh HTTPS sign-in sets the protected cookie and removes the old one rather than exchanging it. HTTPS sign-in and sign-out end the distinct sessions presented under both names before replacing or clearing the cookies.

Do not serve requests from old and new Hub versions at the same time. An older Hub that only reads `hub_session` does not recognize or clear the protected cookie. After rollback, users who received the protected cookie must sign in again. Before restoring a release that reads it, allow protected sessions issued before the rollback to expire (at most 12 hours from the last issuance), or use an approved global sign-out. Otherwise a browser can return with a still-valid protected session that the older release could not end. The cookie change does not require a database rollback.

Every current-session restore rereads the global revocation revision, session expiry and termination state, membership lifecycle, and active assignments, then returns the current effective member or administrator role. Provider-owned authority is active only while its provider remains enabled and its revision remains selected. A retained cookie stops authorizing access after sign-out, expiry, suspension, removal, assignment revocation, provider removal, or a global revision change. Provider revision replacement removes authority from the old revision and stops the cookie only when no other active authority remains.

These expiry, lifecycle, assignment, provider, and global-revision checks are enforced when read. Current Entra evidence may supersede or revoke its own provider assignment and end that membership's sessions; this version does not expose general membership lifecycle operations. The [Entra operator guide](entra-oidc.md#app-roles-and-membership) owns the provider-specific observation and revocation contract.

The migration owns the single global revocation row. Its identity and history are immutable, its revision can only increment by one, and runtime code never recreates a missing row. Admission and restoration fail closed when that authority is missing. Admissions use shared locks for provider selection and revocation authority so unrelated users can proceed concurrently while authority mutations wait.

Restoration reads the current revision, locks active provider rows in key order, then share-locks the global revocation row and rechecks the revision before locking membership, assignments, and the session. It checks the revision again before returning authority. Administrator continuation, Copilot changes, and ending all Hub sessions lock provider rows in key order, then lock the global revocation row exclusively before changing state. This serializes mutations with restoration even when bootstrap or administrator authority has no provider row to lock. Those mutations can briefly block restoration and admission.

Prototype details edits share-lock provider rows in key order and then share-lock the global revocation row before restoring session authority and locking prototype visibility. They keep those locks through the write and detail read-back. Shared provider locks allow sign-in and session restoration to proceed concurrently; provider reconciliation waits for the edit, and the revocation lock can delay global sign-out.

Normal prototype views use the same authority lock order and share-lock repository and prototype visibility while preparing the detail response and recording the introduction. Hub rechecks the session after waits and response preparation. The transaction ends before sending the response.

`GET /api/auth/session` restores the current session and returns its current role plus the membership's provider-neutral presentation identity. `POST /api/auth/session/sign-out` ends it and clears the cookie. Browser sessions have no refresh tokens: a session ends at its fixed expiry and the user signs in again. Hub does not perform provider logout.

Administrator role changes, ending all Hub sessions, and Copilot connection changes require step-up authentication. Each one binds a [sensitive authorization](#administrator-management-authority) to the current session and repeats the current session provider's sign-in before continuing.

Canvas and agent connections are separate from browser sessions and do use refresh tokens. Each renewal issues a new refresh token, and Hub stores only token digests. A new Canvas refresh token replaces the current one when the client first presents it; presenting a replaced token again revokes that connection's grant. A rotated agent refresh token simply stops working. See [Prototype Canvas](prototype-canvas.md) and [Learning foundation](learning-foundation.md).

## HTTP boundary

`POST /api/auth/github/start` begins normal sign-in. `POST /api/auth/github/admin-enrollment/start` verifies the reusable bootstrap secret before beginning administrator enrollment. `GET /api/auth/github/callback` consumes GitHub's callback and redirects with a generic success or denial result.

Signed-out visits to signed-in pages show sign-in on the requested page instead of redirecting to `/`. The sign-in form posts the page's path and query as `return_to`. Start saves it in a short-lived cookie bound to the sign-in's browser binding, so another browser or a later sign-in cannot reuse it. Hub saves only internal page paths of 1,024 characters or fewer. It ignores external and protocol-relative URLs, backslashes, whitespace, control characters, fragments, dot segments, and server-owned paths such as `/api`, `/__replica`, and `/mcp`; sign-in then continues to the default destination. A successful normal sign-in returns to the saved page, which still applies its usual access checks. Otherwise it redirects to `/?authentication=success`. A successful sign-in clears the saved destination; otherwise it expires with the sign-in attempt. Pages with longer addresses show sign-in without saving a destination. Sign-in never replays a form submission.

`POST /api/auth/entra/start`, `POST /api/auth/entra/admin-enrollment/start`, and `GET /api/auth/entra/callback` provide the equivalent explicit Entra flow. Entra administrator enrollment requests a fresh provider login and requires signed `auth_time` evidence from after the saved attempt start.

Administrator management exposes:

- `GET /api/administrators?limit=&before=` for a maximum of 50 effective administrators. `before` is the opaque cursor returned by the previous response.
- `GET /api/administrators/candidates?query=&limit=` for a maximum of 50 active non-administrators matched against their latest authenticated provider login or name.
- `POST /api/administrators/authorizations/start` with an operation and one to 50 target membership UUIDs. It returns the current session provider's `authorizationUrl`, the authorization UUID and expiry while setting the existing browser-binding cookie. The browser navigates to that URL.
- `GET /api/administrators/authorizations/:id` for the verified, unconsumed confirmation contract.
- `POST /api/administrators/authorizations/continue` with the authorization UUID and the exact operation and targets.
- `POST /api/administrators/authorizations/cancel` with the authorization UUID.
- `GET /api/security-audits?limit=&before=` for a maximum of 50 newest Hub-wide security records. `before` is the opaque cursor returned by the previous response. The response exposes only the action, outcome, time, stable actor membership when available, and action-specific allowlisted context.

Global session revocation exposes:

- `GET /api/session-revocation` for the current global revision and counts of active Hub sessions, in-flight authentication attempts, and open sensitive authorizations.
- `POST /api/session-revocation/authorizations/start` with explicit confirmation. It returns the current session provider's authorization URL, authorization UUID, and expiry.
- `GET /api/session-revocation/authorizations/:id` for the verified, unconsumed `END_ALL_HUB_SESSIONS` authorization.
- `POST /api/session-revocation/authorizations/continue` with the authorization UUID. Success atomically ends all sessions and clears the actor's session cookie.
- `POST /api/session-revocation/authorizations/cancel` with the authorization UUID.

The Copilot connection reuses the same sensitive authorization boundary:

- `GET /api/copilot-connection` returns the deployment connection state to a current administrator.
- `POST /api/copilot-connection/authorizations/start` binds `CONNECT_COPILOT` or `DISCONNECT_COPILOT` to the current session, actor membership, and connection generation.
- `GET /api/copilot-connection/authorizations/:id` returns the verified, unconsumed confirmation.
- `POST /api/copilot-connection/authorizations/continue` consumes the authorization and changes the connection.
- `POST /api/copilot-connection/authorizations/cancel` cancels it.

The provider callback returns Copilot operations to `/settings/copilot/confirm`. A connection check runs outside the database transaction; the continuation then locks and compares the saved generation before committing, so a delayed result cannot restore or replace newer connection state.

The retained administrator frontend uses `/settings/administrators` for the roster and candidate search. Every selection and confirmation shows the stable membership UUID plus available provider presentation; a missing profile never hides the target identity. It starts authorization through the JSON API, validates the returned provider URL and then leaves the app through native browser navigation. The provider callback returns to `/settings/administrators/confirm?authorizationId=<uuid>`, where the frontend displays the server-owned operation and targets before continuing or cancelling it through the JSON API. A successful self-removal immediately confirms that Hub ended the current session, removes administrator navigation, and keeps the signed-out completion result visible.

The Hub audit at `/settings/audit?scope=hub` requests up to 50 records from `/api/security-audits`. The repository audit requests `/api/repositories/:repositoryId/security-audit`. Both carry the server's opaque `nextCursor` only as the `before` URL parameter and never show records from another scope. Each row shows the actor membership UUID when available, action, outcome, UTC time, and allowlisted context. Unknown actions appear without additional details.

The retained `/settings/sessions` frontend lets a current administrator inspect active Hub session and pending authorization counts, explicitly confirm the global sign-out, and repeat the current session provider's authorization flow. The callback binds the verified authorization to the live actor session and returns to a server-owned confirmation. Continuing advances the global revocation revision, marks the authorization used, cancels other open sensitive authorizations, ends every open Hub session, and records the success audit in one serializable transaction. The response clears the actor's cookie and keeps the signed-out completion result visible. Pending authentication attempts fail their revision check; product data, public links, and Copilot connection state do not change.

All administrator routes, the Hub-wide security-audit route, and global session-revocation routes require a live effective-administrator session. Mutations require the exact configured application origin. Authorization starts and provider callbacks use the existing database-backed authentication rate limits. Responses use `400` for invalid bounded input, `403` for missing current authority, `409` for stale or conflicting operations, `410` for an unavailable confirmation, and `429` for exhausted authorization attempts.

Start and sign-out requests require the exact configured application origin. Authentication routes use database-backed per-address-digest rate limits, disable response storage, and omit query, form, and cookie payloads from request completion logs. Callback rate limiting runs before callback parsing.

Hub forms and JSON mutations do not send legacy Rails authenticity tokens or CSRF headers. Exact-origin checks protect mutations against cross-site requests. Home sign-in forms submit native, form-encoded requests; the start routes accept only the optional `switch_account=true` choice and reject unknown fields. OAuth state and the browser-binding cookie protect the callback.

The address digest uses the trusted client address. For HTTPS sign-in, set `HUB_TRUSTED_PROXY_HOPS` to the exact protected proxy-chain length (1–10). Leave it at zero for direct HTTP loopback access.

Consumed attempts remain available as short-lived protocol state for ten minutes after consumption so a trusted same-request consumer can reread them. Cleanup removes expired unconsumed attempts and consumed attempts after that fixed retention window; this is not authentication history.

Administrator-enrollment rate limits write at most one durable denial audit for each address-digest window. The first-denial marker, capacity decision, and audit commit atomically; an audit failure rolls them back so a later denial can retry while the response remains `429`.

## Database enforcement

Database guards cover invariants that application validation alone cannot protect across concurrent writers or future code paths. They keep membership ownership and history immutable, keep assignment ownership, provenance, and role immutable, allow only one active administrator-managed assignment per membership, prevent reactivation of revoked administrator-managed assignments, require an assignment identity to belong to the membership user, keep external evidence ordering state immutable and monotonic, permit only first session termination, protect the global revocation identity and exact revision increment, and keep an authorization attempt's server-selected purpose, bootstrap-secret generation, nonce, and revocation generation immutable. Ordinary value-shape and time-order checks remain in the application contracts.

## Local developer sign-in

Run `npm run dev:api` to test Hub on your own machine without registering a GitHub or Entra application. This command enables `HUB_LOCAL_SIGN_IN` and adds a `local` provider with the same start, callback, admission, session, sign-out, rate-limit, and audit behavior as the hosted providers. Its start redirects straight back to `/api/auth/local/callback` instead of an outside sign-in page. The callback always proves one fixed `local-developer` identity with provider-assigned administrator access, so the first sign-in creates an active administrator membership without bootstrap enrollment. Administrator management re-authorizes through the same local flow. Use `npm run dev:api:live` to disable local sign-in and test configured GitHub or Entra providers.

Because anyone who can reach the API could sign in this way, startup requires `NODE_ENV=development` and a local development `DATABASE_URL`. It also requires `HOST` to be `127.0.0.1`, `::1`, or `localhost` and `HUB_APPLICATION_ORIGIN` to be a loopback origin. It cannot be combined with GitHub or Entra sign-in or repository connection settings; a separately configured Copilot GitHub App remains available. Startup chooses the local provider revision itself: it keeps the current revision for an unchanged restart and moves to the next revision after the mode was turned off or the origin changed. When the origin, encryption key, or bootstrap secret is unset, startup uses `http://127.0.0.1:5173` and throwaway secrets. Restarting with a throwaway key only invalidates sign-ins that were in progress.

## Safety boundaries

GitHub and Entra configuration are explicit and independently revisioned. Only the public github.com endpoints and the exact configured single-tenant Entra issuer are accepted. Provider requests have fixed deadlines, reject redirects, and do not store provider tokens or client assertions. Hub revokes the GitHub user token after use as described in [GitHub repository access](#github-repository-access).

## Not implemented

Hub does not provide invitations, general member administration, membership lifecycle management, recovery secrets, setup-only bootstrap consumption, periodic per-user repository permission refresh, browser session refresh tokens, provider logout, account linking, generic OIDC, multi-tenant OIDC, or Entra tenant setup automation.
