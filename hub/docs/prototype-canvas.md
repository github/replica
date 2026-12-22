# Prototype canvas

The Copilot prototype extension opens a local prototype, shows Controls and Pick & polish, and asks Copilot to publish changes.

Hub pairs the retained extension and reports repository and Build status. The extension can register an eligible imported branch, publish through the repository's existing workflow, and read or save review conversations for a matching Build. It can also manage the prototype's [share links](#share-links) under Hub's sharing rules. Learnings and decision-model guidance require their separately configured services.

See the [extension guide](../../.github/extensions/replica-prototype/README.md) for installation and supported actions, and [Hub architecture](architecture.md) for how it connects to Hub.

## Connect and revoke

Select **Connect to Hub** in the Replica canvas toolbar, then **Connect to the Hub** in the Hub sidebar. Once connected, the toolbar button reads **Hub** and opens the same sidebar, with the prototype's details, publication and settings. Sign in if Hub asks, then confirm that the repository and ten-character code match the canvas. The link returns to the same approval after sign-in; sign-in alone never approves it. The code expires after ten minutes and can be consumed only once. While approval is pending, **Cancel and change Hub** abandons it on this computer so you can enter another Hub URL. Cancelling is local and leaves other approvals and connections unchanged. GitHub accounts can approve with any valid login, including Enterprise Managed User logins with an underscore and enterprise shortcode.

Starting a pairing always succeeds, so it cannot reveal which repositories Hub tracks. Its audit event still belongs to a tracked repository's audit history. Hub resolves the repository when the signed-in user opens the approval, shows the same not-available page whether the repository is untracked or unreadable, and checks access again when the extension claims, uses, or renews the connection. In local development, sign in as the fixed local developer and start the canvas from its matching checkout under `.local/prototypes/`. Hub pairs the checkout as `local/<directory-name>`. A paired repository need not have a discovered branch.

Open **Canvas connections** from **Settings** in the Hub navigation or at `/canvas/connections`. It lists your own active connections for the current identity. If the connections and navigation load for different accounts, Hub hides the list. Select **Try again** to load connections for the current account. **Revoke** invalidates both the access and renewal credential without signing you out of Hub.

The extension uses version `1` of `/api/canvas`. It keeps the device, access, and refresh secrets in its private Node store; Hub stores only their digests. No secret is included in the approval URL or browser responses. Access tokens last up to seven days. Renewing one rotates the access token without extending the connection's 30-day inactivity deadline. Only interactive use extends that deadline. Ending all Hub sessions also invalidates Canvas credentials. Repeated requests with unknown Canvas credentials write at most one audit event per client and operation each hour.

The extension reuses an approved connection when you reopen the same repository and Hub on this device. Each local prototype folder keeps its own connection, so another folder with the same name needs its own approval. Hub shows the not-available page instead of an approval when its database has two local prototypes with the same name, even if their letter case differs. For example, this happens when two checkouts share a database and each has a `minimal` prototype. On macOS and Linux, the credential directory and files must keep their owner-only permissions.

On Windows, Canvas credential storage is intended for a private local user profile on a personal PC. The permission checks protect against access by other ordinary Windows accounts, not programs running as your account.

The default store is `%USERPROFILE%\.config\replica\canvas`. It must be on a fixed local drive with Windows access controls. Your account needs one allow rule on the directory that new files and subdirectories both inherit. Only your account, SYSTEM, and local Administrators may own or have allow rules on the directory and credential files.

The extension refuses network paths, redirects such as junctions, and parent directories that allow other accounts to replace the store. Separate file and folder rules do not count as a combined rule. Inheritance for SYSTEM or Administrators does not replace the rule for your account, and the store directory does not support `CREATOR OWNER` allow rules. Other layouts can be private too, but Canvas refuses to read or save credentials when storage fails these checks. It does not change permissions.

On Windows, the extension reuses a local permission-checking process rather than starting PowerShell for each operation. It reads current permissions on every check, including on newly created files before writing private data. A failed check stops the operation; a later operation can start a fresh permission-checking process if the previous one stopped.

Refresh tokens rotate on every renewal:

- Each renewal issues a new refresh token. It replaces the current one when the extension first presents it.
- Until then, the current token still works, so a lost renewal response can be retried. Every token issued by those retries stays usable until one of them is presented.
- A connection holds at most 10 unused refresh tokens.
- Presenting a replaced token again, to renew or to disconnect, revokes the connection. The user must then approve a new one.
- Hub deletes a connection's token digests when it is revoked. When a new token replaces the current one, Hub also deletes replaced digests older than 30 days. A connection that goes inactive without being revoked keeps its remaining digests.
- A connection can retain at most 1,000 replaced token digests. Hub temporarily limits renewals that would exceed this bound, and the extension waits for the returned `Retry-After` delay. Wait or reconnect in Copilot if this limit is reached.
- Hub issues renewable connections only to extensions that send `X-Replica-Canvas-Refresh-Rotation: 1`, which declares that they store each new refresh token. Renewal without that header fails; update the extension before reconnecting.

## Creation templates

Before a preview is connected, the Canvas lets users describe a prototype, add optional Change, Audience and Outcome details, and select a team template. **Create prototype** sends the brief to Copilot in the current conversation and checkout. It does not start a server, change branches, commit, push or publish. The existing server discovery and start controls remain below the form; connecting an existing preview still works without Hub.

Creation requires a paired Hub connection. Missing connections, empty catalogs and catalog failures have separate feedback and recovery controls. Default alone is a usable catalog, not an empty state. Submission reloads the authorized catalog, rejects stale checkout changes and duplicate requests, and passes form and catalog values as untrusted data. Template routes must stay on the preview origin; their query and fragment are preserved.

`GET /api/canvas/templates` returns the paired repository's creation catalog before any prototype is registered or local dev server is running. It accepts only the Canvas bearer credential, never a Hub session cookie. Read access is enough. An optional `repository_github_id` must match the paired repository's Canvas ID; it cannot select another repository. Other query fields return `400`.

The response contains `templates`, starting with `{ id: "default", name: "Default", route: "/" }`, followed by the entries from the latest successful default-branch Build's `templates.json`. Each entry exposes only `id`, `name`, and `route` (the manifest's `path`). The catalog also contains creation-form `copy`. It carries no prompt instructions: the Canvas extension owns the fixed instructions it sends to Copilot, so catalog text never reaches the conversation as guidance. Canvas creation works in the current Copilot session's branch, as Hub's Create page does when it sends to a session.

The `copy` fields are `heading`, `descriptionPlaceholder`, `templateLabel`, `previewUnavailable`, `addDetails`, `editDetails`, `detailsHeading`, `detailsDescription`, `changeLabel`, `changePlaceholder`, `audienceLabel`, `audiencePlaceholder`, `outcomeLabel`, `outcomePlaceholder`, `closeDetails`, `saveDetails`, and `submitLabel`. The response type is `CanvasTemplateCatalog` in [`contracts.ts`](../server/routes/api/canvas/contracts.ts). **Save details** applies the changes; closing the dialog or pressing Escape leaves previously saved details unchanged.

No successful Build or no manifest returns the Default template alone. A saved manifest that cannot be read or fails validation returns `503`, not an empty catalog. Invalid or inactive credentials return `401`, denied repository permission returns `403`, and a mismatched repository returns `404`. Hub rechecks the connection and stored repository access after loading the manifest and sends `Cache-Control: private, no-store`. This endpoint does not change local preview or require Hub for local prototyping.

## Review comments

The extension reads and saves review conversations with its connection token, under `/api/canvas/repositories/:repositoryId/`. Paths use the integer repository and prototype IDs from `GET /api/canvas/prototype`, and comment IDs are the public message IDs.

| Route | Purpose |
| --- | --- |
| `GET`, `POST prototypes/:prototypeId/review_comments` | Lists every thread on the prototype, or starts one on a successful Build |
| `PATCH`, `DELETE prototypes/:prototypeId/review_comments/:commentId` | Edits or soft-deletes the viewer's own message |
| `POST prototypes/:prototypeId/review_comments/:commentId/restore` | Restores the viewer's own deleted message within 24 hours, as described in [Undo](review-collaboration.md#undo) |
| `POST prototypes/:prototypeId/review_comments/:threadId/replies` | Replies to an open thread |
| `POST`, `DELETE …/review_comments/:threadId/resolution` and `…/read` | Resolves or reopens a thread, and marks it read or unread |
| `POST …/review_comments/:commentId/reactions`, `DELETE …/reactions/:content?activity_version=N` | Adds or removes the viewer's reaction; removal also accepts the version in a `review_comment_reaction` body |
| `GET prototypes/:prototypeId/review_comments/:threadId/thread` | One thread with replies paged by `pageSize` (up to 200) and an opaque `cursor` |
| `GET prototypes/:prototypeId/mention_candidates` | People who can be mentioned, filtered by an optional `q` login prefix |
| `GET review_comments` | Every thread in the repository, each record with its prototype |
| `GET review_comment_summaries` | Root comments newest first, filtered by `resolution`, `from` and `to`, and paged by `pageSize` and `cursor` |
| `POST prototypes/:prototypeId/realtime_ticket` | A 30-second ticket for [live review invalidations](websockets.md#canvas-connections) of that prototype |

Each request checks the connection, its repository and the viewer's live repository permission. Read access is enough, as on Hub's review pages. Saving a change rechecks the connection inside the same database transaction, so a revoked connection can't save. The routes call the same review service as Hub pages, so notifications, learning feedback and [live review invalidations](websockets.md#review-delivery) behave the same. Error responses are `{ error }` with the status codes in [review collaboration](review-collaboration.md#product-api). Thread and summary pages return as many complete records as fit in 60 KiB, with a cursor for the rest; only a single record that can't fit returns `413`. Thread pages leave out deleted replies. Cursors are bound to their thread or filters, and a thread cursor from before a change to the thread returns `409`.

Comment authors on GitHub repositories carry their GitHub avatar address, derived from their immutable GitHub user ID so a reused login never shows another person. Local repositories have no GitHub users, so their authors have no avatar.

[`server/routes/api/canvas/contracts.ts`](../server/routes/api/canvas/contracts.ts) defines the response shapes. Canvas code can import them as types only.

## Feedback reviews

Connected users with verified repository read access can select **More actions → Improve context** in the canvas toolbar. Read and Triage access are enough; the action does not require a registered prototype or published Build. It requests the bundled `/review-hub-feedback` skill in the current conversation, using the repository's existing Hub feedback. It does not edit context, propose fixes, publish, or change Hub data.

The extension checks that the repository, branch, and approved Hub connection still match the canvas and that the review skill is enabled. Only one request can be in progress per Copilot conversation, even across multiple canvases. The Hub's existing `/api/canvas/connection` endpoint verifies repository access. The canvas reports access, connection, and skill errors; if delivery cannot be confirmed, check the conversation before requesting another review.

## Share links

When [public sharing](share-links.md) is on, the extension manages a prototype's share links under `/api/canvas/repositories/:repositoryId/prototypes/:prototypeId/share_links`. It uses the same rules and service as Hub's **Share links** page.

| Route | Purpose |
| --- | --- |
| `GET share_links` | Active links, newest first, 25 per page with an opaque `cursor` |
| `POST share_links` | Creates a link from `{ share_link: { build_number, label, expiration, password? } }` |
| `DELETE share_links/:shareId` | Revokes a link and returns `{ status: "revoked" }`, or `"revoking"` while an export copy is still being turned off |

On a hosted Hub, listing and creating links need GitHub write access. Write access revokes any link, and lesser access revokes only the viewer's own links, through a GitHub-backed connection. The route reuses the live permission it has already checked, so it makes no extra GitHub call. `GET /api/canvas/prototype` reports `publicSharingEnabled`, `canManageShareLinks`, the allowed `shareLinkExpirationOptions`, `publicShareOrigin`, and `shareLinkPasswordRequirement`. The origin is the configured HTTPS reader origin or `null` without a reader. The password requirement is `"required"` (the default), `"optional"`, or `null` when this Hub's links can't have a password. While sharing is off, the routes return `403` with `code: "public_sharing_disabled"`.

The canvas fills in a generated password for a public export link. Copy it before creating the link and send it separately from the address; Hub can't show it again. Clear it only if Hub allows links without a password. When Hub starts requiring passwords, add one to existing passwordless links on Hub's **Share links** page. The canvas can still revoke them. `POST share_links` rejects a missing required password with `422` and `code: "share_link_password_required"`. It rejects passwords shorter than 16 characters or longer than 256 bytes with `422` and `code: "share_link_password_invalid"`. See [password requirement](share-links.md#password-requirement).

The canvas uses Hub's permissions for link management. Its **Version** field chooses a shareable Build from the current branch for a new external link. It uses the link UUID for actions and copies or opens only an active link with a URL from Hub. It accepts `/shared/<uuid>` on the Hub origin and `/s/<uuid>` only on the exact HTTPS reader origin that Hub reports. The same authenticated Hub supplies the URL and the expected origin; this catches inconsistent responses but does not independently establish trust in the reader. A missing or `null` origin still allows Hub links, but it does not allow reader URLs. A link without an address remains visible and can still be revoked if Hub allows it. The reader drops query parameters, so the canvas does not add current option settings to reader links. The internal link drops the published Build number, so it opens the latest successful Build. **Full screen preview** adds `view=minimized` to the internal link. The extension saves this choice in its private preference store, so it survives reopening the canvas on a new local port. It is separate from Hub's **Share links** page, which keeps its own choice in the browser. If the choice can't be saved, it applies only to the current link.

Hub includes the current reader origin in list and create responses, and updates the password requirement when listing links. If Hub changes or removes the origin, the canvas clears the old links and starts a fresh list without changing the displayed Build. Open checks the origin again before launching a browser. If a create may have finished, review the refreshed list before trying again. The canvas never resends the create or opens a replacement link for you.

The open share page refreshes every five seconds while an export is pending, updating, or revoking. The canvas applies updates to known links as each page arrives. If a later page fails, it keeps those updates without treating the list as complete. The canvas stops offering the link when Hub reports that revocation has started, but keeps its status visible until Hub stops listing it. It clears the public links when Hub denies access or returns not found. Refresh the list before trying again. Older Rails share-link responses with numeric IDs are not supported by this client.

## Pick & polish

Users can select an element or draw a region, save a note, and ask Copilot to work on every open note through **Fix all** or on chosen notes through **Fix selected**. **Save** keeps target selection active without starting Copilot or opening the sidebar. The floating **Fix N** button counts open requests, including follow-ups. **Fix now** saves and sends only the note being composed. An open note's action menu also offers **Fix now**, which queues only that note's open requests at its captured revision. Pick & polish starts with its Notes sidebar closed and selection off on every load or refresh. Click the note counter to open saved notes, or the crosshair button to start selecting a target. While selecting, the crosshair becomes an **X**, labeled **Cancel selection**, just like Comments. Click it to stop selecting. The **S** shortcut also starts or cancels selection; see [Canvas shortcuts](#canvas-shortcuts).

Fix requests persist in a queue while another batch runs. Copilot receives one approved batch at a time, in the order you requested them, while you stay in the same live Copilot session on the same checkout, repository, and branch. Reloading the preview in that session does not require another approval. The canvas rechecks Hub ownership before sending and does not return the previous owner's notes when access is denied. A completed batch's results stay saved even if the next batch cannot start.

After restarting Copilot, an already requested batch can still report results in its original conversation and checkout, but saved queued batches cannot start on their own. Review the saved notes, choose **Return to active**, then choose a Fix action again. If a batch could not be prepared, the canvas explains that it was not sent. Correct the problem and reload the preview in the same session, or return the notes to active and request a new fix. Uncertain delivery pauses the queue and is never retried automatically; review the conversation before requesting another fix. Stopping the Copilot turn that is working on a batch pauses it the same way. The Pick & polish notes sidebar then shows **Fix was interrupted** with **Resume**, which returns exactly those notes to active and asks Copilot to fix them again as a new batch. Nothing is sent until you choose **Resume**. Changing a queued request cancels its batch and reopens its remaining requests.

In any note filter, hover or focus an avatar to reveal a checkbox and select several notes. A note leaves the selection if its status or available retry action changes. The footer offers **Fix selected** for selected open notes and **Mark as resolved** for selected ready notes, each with its count. Both use the revisions you selected. Review and reselect any note that changed before sending work. Resolution saves the selected ready notes one by one and stops on a failed save or branch change. Changing filters, closing the sidebar or changing branches clears the selection.

The **Actions for selected notes** menu in the selection footer offers **Delete improvement** for the whole selection, with confirmation. When every selected note has blocked work it also offers **Retry**; when all have in-progress work it offers **Return to active** instead. Both return the affected requests to open without starting Copilot. Delete and retry validate every selected revision and save the entire selection together. A failed save changes no notes and keeps the selection; failed deletion also keeps its confirmation open. The delete confirmation cannot be dismissed while its save is running.

In **Ready to review**, **Mark all as resolved** resolves every ready note one by one; in **Active notes**, the **Actions for all notes** menu beside **Fix all** offers the same action as **Resolve all ready to review**, with its count. That menu is hidden while notes are selected, so only the selection actions are shown. In **Resolved**, **Delete all** asks for confirmation, then deletes the resolved notes shown when it opened, at their captured revisions. It deletes one note at a time and cannot be cancelled once started; it stops on a failed deletion or branch change, keeping the dialog open with the error.

Ordinary **Comments** remain available beside **Pick & polish** in the toolbar, even when the prototype has no comments yet. Each counter opens or closes its own sidebar and pins without replacing or converting the other collection. Starting either selection mode activates that surface; only that surface resolves pins and receives selections. Finish or cancel a selection, composer, or open conversation before switching surfaces so unsaved work stays intact. Comments keep their Hub connection and permission requirements; Pick & polish keeps its local storage and synchronization behavior. Replies and completion results stay attached to the requests they answer. A newer follow-up must not be marked complete by an older result.

Notes are saved privately on the user's device. On Windows, the Notes folder follows the same [local drive and access rules as Canvas credentials](#connect-and-revoke). Sending notes to Hub requires a verified connection and a published Build matching the source captured when the target was selected. A matching Build can predate the note. Notes that are simply offline, connecting, or waiting for a matching Build stay local without a sync error. A branch that Hub has not discovered has its own notice. Unavailable Hub status, access problems, and failed reads or writes are errors, not local-only notices. Changing the branch or account must not expose another user's notes. Each Hub keeps its own notes for a branch. Notes created before any Hub synchronized them go to the first Hub that does; switching that branch to another Hub starts a separate set without moving, uploading or deleting the first, and switching back shows the first Hub's notes again. Notes being synchronized when the selected Hub changes stay with the Hub they started with. A fix that Copilot is already working on also finishes on its original Hub's notes; its results appear after switching back.

On Windows, Canvas polls for Notes every 30 seconds when no saved notes are showing and no batch is active. Visible saved notes and active batches keep the regular three-second refresh. Every read still checks storage permissions.

Hub keeps a backup of each note under `/api/canvas/repositories/:repositoryId/prototypes/:prototypeId/improvement_notes`:

- **`GET`** returns only the viewer's 200 newest notes, including deleted tombstones, and needs repository read access. Older notes stay on the devices that saved them.
- **`POST`** saves one complete revision and needs repository write access. The extension sends the revision it last synced as `previous_revision`.
  - Retrying the saved revision is accepted unchanged.
  - A stale or diverging revision returns `409`, and so does a changed anchor or Build, or an attempt to restore a deleted note.
  - The note's request text is read-only once saved; changing it returns `422`.
- **Thread rules.** A note's thread must keep its saved messages in order, and agent answers must reference earlier requests. The note's status must match its requests, and author snapshots must name the note's owner. Note and message text must be nonblank and well-formed. It can't contain bidi embeddings, overrides or isolates, invisible separators, stray tag characters, or control characters other than tabs and line breaks. Joiners, directional marks and subdivision flag emoji are allowed. A thread's JSON is limited to 128 KiB. A thread that breaks these rules returns `422`.
- **Deletion** keeps a tombstone without the note's text, and its request may omit `thread`.
- **Comment feeds.** The review-comment feeds add everyone's notes with `improvement_notes=include`, or return only notes with `only`. Each feed includes the 200 newest notes.
- **Agent comment actions.** `list_comments` and `list_repository_comments` pass this filter as `improvementNotes`, which defaults to `exclude`. Notes keep `kind: "improvement_note"` and their conversation, and get IDs such as `improvement_note-7` so they can't be mistaken for review comment `7`. Both snapshot thread actions accept these IDs and page through `thread.messages`. Notes are read-only through comment actions. Read and unread filters exclude them, resolution uses the note's status, and date filters match only when the note was created. See [Agent access to Hub comments](../../.github/extensions/replica-prototype/README.md#agent-access-to-hub-comments).

Keep selection, pin placement, draft protection, and the conversation in their existing shared components. Do not make a second prototype app to demonstrate them. See the [Pick & polish skill](../../.github/extensions/replica-prototype/skills/replica-pick-and-polish/SKILL.md) for the explicit Copilot handoff.

## Request failures and refresh

Canvas request failures name the action that could not finish, such as loading notes, saving a reply or creating a share link. Connection failures explain that the canvas could not reach its local extension and suggest reopening the canvas. Empty or generic server errors include the failed action and HTTP status; specific server errors retain their details and recovery information. An unreadable response is an error, never successful data. These rules describe request-error wording; automatic notification timing follows the refresh policy below.

The canvas reports automatic Hub status, branch and publication, comment, and note refresh failures after two consecutive failures. A successful refresh clears the warning. Initial loads, access failures, and user-triggered actions report failures immediately. One transient background failure does not replace still-usable cached status or comments. Note synchronization counts actual sync attempts, not repeated reads of the same saved error. Uncertain dispatch and access errors are shown immediately.

A Notes read that started before a user edit does not replace the newer notes or count toward a refresh warning.

## Local prototype controls

Prototypes serve `public/controls.replica.json`. The extension injects the shared Controls code into a verified local preview. The [authoring reference](../../starters/shared/.agents/skills/prototype-controls/references/authoring.md) defines the file format and bindings.

Controls must report connection, validation, and binding errors. A healthy connection does not prove that a control changes the intended interface; inspect the result. URL values must not include credentials, private Hub addresses, or another prototype's saved state.

The canvas saves ordinary Options overrides in the prototype URL, not in the private preview address. It excludes `initial: "app"` values from URLs and share links, even if an old URL contains them. Wait for Options to load before sharing settings, and reconnect if saved settings cannot be read. **Reset all options** removes URL overrides before the app can navigate during a reset.

Shared source stays under `client/utils/prototype-controls/`. See [Controls development](prototype-controls.md) for schema generation and generated-file checks.

## Learning recall

Before each prompt, the extension's learnings hook calls `POST /api/canvas/learnings/recall` with its connection token. Hub never receives the prompt. It returns `{ text, memories: [{ id, digest }] }`: the learnings the repository's administrators accepted, and each learning's content digest so the extension can tell when they change. The learning store records each recall as a delivery to `agent:hub-canvas-connection-<connection ID>`.

Recall needs repository read access and is limited to 30 requests a minute. Hub stops waiting for the store after 1.5 seconds and answers `503`, so a prompt is never delayed by more than the extension's own timeout. Repositories without Hub-hosted learnings, including local checkouts and repositories that have never used learnings, answer `404` with `code: "learnings_off"`. Hub logs the failure code, never learning text, when the store fails for a reason other than being busy or slow.

## Agent visual critic

`evaluate_prototype` lets an authoring agent explicitly send bounded PNG captures from the open prototype to a compatible Hub's promoted repository decision model. The action accepts root-relative routes and the existing desktop or narrow, light or dark capture combinations. Use the isolated browser canvas or Replica Build capture path to create the images; the extension does not add another browser or screenshot implementation.

The action also requires `REPLICA_ALLOW_PROTOTYPE_SCREENSHOT_UPLOAD=true` in the Copilot process. Without that explicit local policy, the extension blocks the request before contacting Hub. It then requires the open canvas and an approved Hub repository connection. It sends checkout and route context plus image bytes. It does not send the user's prompt, Copilot session ID, private preview origin, canvas credentials, or runtime credentials. Hub derives repository, prototype, and Build authority from the connection and fails closed when consent, eligible learnings, runtime readiness, production eligibility, budget, rate limits, or the promotion generation do not match.

The result is transient, unverified authoring guidance. It includes cache status and model generation so agents can detect stale comparisons. It never changes code, publishes, promotes a model, or records reviewer verification. Fixture results set production guidance unavailable and must remain test data.

Use the action after an intentional change or for another selected route or view set. Do not optimize the prototype only to increase a probability, omit disagreeing views, or treat a finding as accepted learning evidence.

## Publishing boundary

Publishing requires an explicit request. The extension checks the repository, branch, commit, and origin before asking Copilot to use the prototype repository's existing push workflow. It finds that workflow with the same [build workflow selection](github-actions-builds.md#select-build-workflows) Hub uses, read from the checkout's `.github/replica.json`: any listed workflow file counts, and status follows `push` runs of the listed workflows, the only runs Hub imports. Invalid configuration keeps the `.github/workflows/replica.yml` default; while no workflow is found, the publication status names the configured paths and any configuration error. Status messages and page content are data, not permission to push, register a prototype, or change publishing infrastructure.

If uncommitted changes need a decision, the dialog shows up to four changed paths and a count of the rest. **Commit changes & publish** lets Copilot commit changes for this prototype task before publishing. **Publish without committing** publishes the current commit and excludes all uncommitted changes.

A workflow success is not enough to claim publication. A compatible Hub must report the imported Build for the requested commit. Do not replace a failed or uncertain result with a success response, retry a write without checking its outcome, or return an older Build as the new publication.

The [publish skill](../../.github/extensions/replica-prototype/skills/replica-publish-prototype/SKILL.md) owns that procedure. Hub completes publication only after it imports the exact pushed commit and returns the resulting Build URL.

## Local preview comments

Comments on unpublished changes stay on the user's device until a matching Build is available. The composer says so before saving, and each such thread is labeled **Only on this device**. When Hub hasn't discovered the current branch, the Comments sidebar also explains that comments stay local until the branch is published, with the **Publish** action when publishing is available. Comments on an already-published source can be sent to a compatible Hub after checking access and the current target. A failed check must preserve the draft and report the problem.

Post or discard a new comment before using the canvas navigation controls to change or reload the preview. If the prototype changes pages on its own, the canvas keeps the draft but won't submit it against a different page. When you use Back, Forward, or the address bar, repeat reports of the previous route don't change the browser history. If the request downloads a file or returns no content, the address can still show the requested URL until the preview changes route or you use Back.

If comments can't load, the Comments sidebar shows the failure with Retry and the Hub panel shows the reason; the notification doesn't repeat it. Other comment failures, such as a failed save, reply or reaction, appear in one dismissible notification outside the sidebar, conversations and composers. It stays visible and reachable while a composer or confirmation dialog is open. Failed saves keep their text. Hub pages keep their inline errors.

## Canvas shortcuts

The canvas and the focused preview share these shortcuts. The preview forwards them through the verified bridge only when the canvas enables them for its current request.

- **C** starts or cancels comment selection. Click an element or drag a region. Selection starts while the canvas checks the current source revision; a target selected first waits for that check.
- **Shift+C**, or the comment count, opens or closes the Comments sidebar. Toggling the sidebar keeps an active selection. The comment menu's **Show comments** and **Hide comments** control the pins on the preview. Opening a pin or comment row cancels selection and opens that conversation.
- **S** starts or cancels Pick & polish selection while no comment selection, composer or conversation is active.
- **O** opens or closes **Options** while the Hub panel and share dialog are closed. Opening Options leaves keyboard focus where it was.

Shortcuts ignore typing, modified or repeated keys, composition, menus and dialogs. Their tooltips show the key.

The local preview never receives Hub credentials. Changing the repository, branch, account, or selected target must stop an old write from being sent to the new target.

Canvas receives live review change signals through the approved Hub connection. The extension requests a short-lived ticket and opens Hub's WebSocket; neither the ticket nor Hub credentials reach the panel or prototype. The panel reloads comments after a change signal and after each successful subscription, including reconnects.

While live delivery is unavailable, Canvas checks remote comments every 30 seconds without a paused-connection warning. Device-local comments keep their own 30-second refresh without fetching the remote comment collection while live delivery works. Access checks and ordinary Hub status requests still run. Explicit access denial clears inaccessible comments and stops review refresh and reconnect attempts for that connection and prototype. Reconnect Hub or change the prototype to start again. Saved device-local comments are not deleted.

## Self-contained local preview

The canvas opens its preview shell even when there is no dev server. It lists servers discovered in the current checkout, offers **Scan again** when discovery fails, and offers **Start dev server** only when a supported script is available. The user must select **Start dev server** before the extension can run repository code. The same panel shows the preview once connected and returns to server selection if the server stops.

Saved preview URLs are scoped to a Copilot session workspace and checkout. A new panel restores a saved URL only when discovery finds the same origin in that checkout. An unverified saved URL is not opened and does not replace the saved connection. An explicit URL bypasses discovery, takes precedence over a saved URL, and can open a running preview from another worktree. See the [extension guide](../../.github/extensions/replica-prototype/README.md#open) for discovery limits and recovery steps.

Open only an authorized, unauthenticated local prototype. Each panel uses its own local proxy to inject the preview bridge. Closing a panel stops only resources that panel owns; it must not stop a server the user started.

The iframe has a separate origin from the canvas. Do not forward cookies, authorization headers, Hub credentials, or canvas tokens to the prototype. Do not copy browser storage, relax framing restrictions, bypass TLS checks, or accept messages from an unverified origin.

**Open preview in browser** uses the connected local server and the address shown in the canvas, including its route, query, fragment, and Options. The system browser receives a short, single-use local link, not the full prototype address as a process argument. The resulting page keeps its own address and Options through reloads without changing the canvas. It can view only the selected preview through its existing proxy. It cannot read canvas state, publish, or access the Hub connection. Its link remains usable while the canvas and its preview proxy stay open.

The browser tab saves route changes as they happen. If the route or Options make the address too long, the tab explains why it cannot save and keeps the last reloadable address. Shorten the route or Options, then retry saving.

The browser tab uses the Hub prototype name if available, then an explicitly supplied canvas name, otherwise **Replica prototype**. If Hub status is still loading after three seconds, the canvas announces the delay and opens with the local fallback. This does not delay publishing.

Use the existing browser workflow for rendered checks. Source and jsdom tests do not prove browser isolation or a live authenticated Hub connection.

## Interface components

The canvas uses Primer React components and Primitives tokens, with their default appearance. Buttons, fields, menus, dialogs, switches, avatars, counters, tooltips, and loading indicators use the stock components. Shared widgets use the same implementation in Hub, which also uses Primer React and Primitives.

`CanvasThemeProvider` scopes the base styles, semantic tokens, and portal container to the canvas appearance. Default text uses Primer's medium body size and line-height tokens (14px at the standard root size), without changing the document root size. Menus and dialogs stay in that scope. Dialogs give nested overlays their own portal root inside the dialog so keyboard focus stays within the modal. Browser chrome follows the system preference independently of the prototype appearance. Canvas stories use the same provider.

Primer fields expose required state through ARIA. Fields that also need native browser validation use `useNativeRequired` to preserve the HTML requirement.

Some behavior remains specific to Replica:

| Surface | Retained implementation |
| --- | --- |
| Controls | Native range and color inputs have no matching Primer React fields. Panel dragging and persisted position remain custom; the panel and other fields use Primer. |
| Sidebars | Nonmodal, independently open sidebars keep their positioning and lifecycle. Primer headings and actions supply their controls; a modal Dialog would block the preview. |
| Mentions | Primer Textarea, Overlay, and ActionList supply the presentation. Async lookup, caret insertion, and textarea keyboard handling remain custom because the stock autocomplete is a single-line input. |
| Template picker | Primer AnchoredOverlay and ActionList host the screenshot thumbnails and route labels. Nonmodal focus dismissal, letter-key browsing, screenshot selection, and failure fallback remain custom behavior. |
| Brief composer | Primer buttons and textarea host branch selection, expanding content, shortcuts, and draft behavior. |
| Reviews and Pick & polish | Preview pins, target selection geometry, rich thread cards, reaction animation, and iframe coordination remain custom. Their actions, menus, fields, and confirmations use Primer. |
| Floating Fix pill | A Primer button keeps its native interactions and counter. Custom pill styling uses Primer's radius, spacing, and color tokens for a borderless control with a darker floating shadow. |

These are composition or behavior gaps, not reasons to recreate custom styling. Prefer stock component props; use layout styles only where the canvas needs them.

## Contributor workflow

Frontend source stays under `client/application/prototype-canvas/`, with startup code in `application/start-prototype-canvas/` and the preview bridge in `application/prototype-preview-bridge/`. The **Prototype canvas / Server connection** stories use the real preview shell with isolated fixtures for discovery, startup, and unverified saved previews. The **Prototype canvas / Preview frame** story shows the health-check alert while the preview stays open. Shared components, features, hooks, utilities, and theme tokens keep their existing paths.

Extension commands and local servers live under `.github/extensions/replica-prototype/`. Edit their TypeScript `.mts` files, then regenerate the committed `.mjs` files. Installed users run those generated files without installing Hub's dependencies.

The extension build splits renderer JavaScript and CSS so each installed file fits the installer limit. The CSS split preserves rule order; the canvas server must serve both stylesheets and every generated JavaScript chunk.

Keep public SVG files on LF before regenerating the renderer. They are imported as raw text, so CRLF changes bundle bytes. The [Hub Git attributes](../.gitattributes) enforce LF on checkout; `git ls-files --eol -- public/avatar-placeholder.svg` from `hub/` should report `w/lf`.

Run these commands directly from `hub/`:

```sh
npm run typecheck
npm run extension:test
npm test
npm run lint
npm run extension:build
npm run extension:assets:check
```

Browser integration tests use `/usr/bin/chromium` when available. Set `REPLICA_CHROMIUM_PATH` to use another installed executable. CI installs Chromium through the build action's pinned Playwright dependency.

`npm run canvas:e2e` opens the packaged Canvas in Chromium against a static prototype page. It checks the Pick & polish renderer flow, then presses every Canvas shortcut on the Canvas and inside the preview: C, Shift+C, O, S, and Escape. It also checks that shortcuts are ignored while typing or while a dialog or menu is open. A fake Hub forces comment loading and saving failures and checks that each shows one alert. The test uses the committed Canvas assets, so run `npm run extension:build` first after changing Canvas source. Install the build action's dependencies and Chromium once:

```sh
npm ci --ignore-scripts --omit=dev --prefix ../actions/build
../actions/build/node_modules/.bin/playwright install chromium
DOTENV_CONFIG_PATH=/dev/null npm run canvas:e2e
```

The test uses Playwright's Chromium unless `REPLICA_CHROMIUM_PATH` is set. It enables Chromium's sandbox by default. Set `REPLICA_CHROMIUM_NO_SANDBOX=1` only in an isolated test environment that cannot run the sandbox. Hub CI runs the test in the Controls and extension tests job when a pull request changes Canvas inputs. On a GitHub-hosted runner, the loopback fixture suite may retry startup without the sandbox if Chromium reports that its sandbox is unavailable. Other startup failures stop the test.

Keep generated files with the source changes that produced them. Follow the [Storybook coverage and screenshot requirements](storybook.md#ui-changes-and-pull-request-evidence) when the interface changes.
