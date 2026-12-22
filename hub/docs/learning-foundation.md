# Learning foundation

Hub can persist one deployment-wide Copilot connection and run the host-neutral [`replica-learning`](../../packages/learning/README.md) command through a bounded process boundary. The repository Learnings API reads exact evidence, accepted guidance, recall previews, and persisted run history; records accept, edit, reject, and retire decisions; and queues explicit runs. Workers import complete review snapshots, label and consolidate them, and redact deleted comment text. Authenticated agent connections deliver accepted learnings and, with repository-specific consent, import Pick & polish notes without storing chat messages.

The package remains the authority for consent, purpose, evidence, approval, redaction, and learning lifecycle rules. Hub does not reimplement those rules.

## Enable learnings in a deployed Hub

Learning is available after the deployment has durable learning storage and a verified Copilot connection. New Azure installations configure a separate PostgreSQL learning login in the installation wizard. Existing installations must keep their current store until any SQLite history has been imported and verified; follow the migration steps in [Private storage](#private-storage) before adding `learning_database_secret`. Other deployments need a persistent `REPLICA_LEARNING_ROOT` or a separately provisioned PostgreSQL learning database and runtime role.

An operator configures a Copilot credential provider and restarts Hub and its workers. On Azure, run `npm run setup:post` and choose **Configure Learning consent** to decide whether a Hub administrator's next Copilot connection may consent to review-comment learning across repositories. The default is off. Connect or reconnect Copilot at `/settings/copilot` to record the administrator's consent. Turning the switch off immediately stops Hub from using deployment-wide consent, but does not erase the saved consent. Reconnect Copilot while the switch is off to clear it; if the switch is re-enabled before then, the saved consent becomes active again. Repository-specific consent remains in effect while deployment-wide consent is off. See [Copilot connection](copilot.md) for provider setup and authorization. Without a verified connection, Learnings stays visible but cannot run.

Repository administrators can request the first run for a repository. That request records consent to use its review comments unless a Hub administrator already consented deployment-wide. Daily runs remain off unless `REPLICA_LEARNING_AUTOMATIC_RUNS=true` is configured. Repository administrators can turn review-comment learning off in **Learning settings**. They can separately allow Hub to learn from Pick & polish notes; Hub stores only those notes, never the surrounding chat messages. Turning either repository setting off does not remove accepted Learnings.

## Copilot connection

Hub obtains Copilot access through a credential provider. No provider is configured by default. Production deployments can select `github-app-installation` to bill Copilot requests to one organization through the Hub GitHub App installation. Hub signs a short-lived App JWT, requests a fresh installation token with only read-only Copilot Requests permission for each command, passes it only to that command, and never persists it. Simple and local deployments may explicitly select `ambient-cli`, which uses the account signed in where Hub runs, or `environment-token`, which reads `REPLICA_COPILOT_TOKEN` from the deployment's secret store. Hub asks `replica-learning copilot status` to verify the credential before it saves the connection. The database stores the administrator membership, provider key, stable provider-configuration digest, verification time, refusal time when applicable, and a generation counter. It never stores or returns the credential.

The verification request runs before the database transaction. Hub then locks the persistent generation row, rereads the live administrator session, and refuses to commit if another connection or disconnection happened while Copilot answered. The connection change and its typed security audit commit together.

Changing the active provider or its configuration digest makes the saved connection inactive until an administrator checks and reconnects it. For the environment provider, replacing `REPLICA_COPILOT_TOKEN` changes that digest. Hub never treats an unverified credential configuration as connected.

The GitHub App digest contains the stable App ID, organization login, and installation ID, but never signing material or an installation token. Rotating the App private key or changing a workload-backed signer does not change the connection identity. Changing the App, organization, or installation does. Installation removal and Copilot Requests permission denial are terminal refusals for that configuration; rate limits, network errors, and GitHub service failures remain transient failures. Hub never falls back to a personal credential mode.

App JWT signing is an explicit integration boundary in code. The shipped runtime uses `GITHUB_APP_PRIVATE_KEY_BASE64`, or the `GITHUB_APP_PRIVATE_KEY` PEM override when set. A future governed runtime composition can replace the signer with secret-store or workload-backed signing without exposing key material to the learning command.

Disconnecting removes the connection record and advances the generation. It does not remove the operator's credential source or any learning store.

## Private storage

`REPLICA_LEARNING_ROOT` defaults to `storage/learning`. It must be a dedicated directory outside every configured static-file root. Hub rejects the filesystem root, the Hub application root, the shared `storage` root, the source public directory, the configured built-client directory and their descendants, files, and paths containing symbolic links. The check runs at startup and again when a repository store is prepared.

Hub uses the persisted GitHub repository ID as the package scope, `github.com/repositories/<github-repository-id>`. With SQLite, the private directory is `<root>/repositories/<hub-repository-uuid>`. The store primitive creates that directory with mode `0700` and writes the package's default `config.json` with mode `0600` only when it is absent. Existing configuration remains operator-owned.

Set `REPLICA_LEARNING_DATABASE_URL` to select the package's PostgreSQL provider. Hub gives each command a private temporary config and does not create a repository store directory. Setup migrates the package schema with a separate privileged URL and grants the learning runtime login access only to that schema. See [PostgreSQL storage](../../packages/learning/README.md#postgresql-storage).

Hub preserves the built-in labeling and consolidation settings in an existing repository `config.json` while that directory remains mounted. For a new PostgreSQL store, an operator can instead place the same package configuration in `<root>/repositories/<hub-repository-uuid>/postgres-config.json`. Keep it private and available to every Hub process. Hub selects PostgreSQL regardless of its `memory` setting. Do not keep both configuration files in one directory. Custom labeler or consolidator modules are not supported in this mode; Hub refuses them instead of silently changing the settings. Without either file, Hub uses its defaults and needs no repository configuration directory.

Before switching an existing installation, stop Hub and older clients, inventory every repository's existing store, and import each one offline using the package's `import-sqlite` command. Convert a non-SQLite store using `migrate-scope` first. Keep each old directory mounted for its first decision-model preflight after the switch, so Hub can migrate its retry-stable review snapshot metadata into the Hub database. Do not remove the old storage until every destination has been verified, and never restart older clients against the retained copies. Mixed SQLite and PostgreSQL writers are not supported. New PostgreSQL writes are not copied back to SQLite, so rolling back to the old store requires a separate, verified migration. If a local repository directory contains anything other than `postgres-config.json`, Hub refuses to open the PostgreSQL scope until its import receipt exists. A directory that is no longer mounted cannot provide this check, so inventory and import it before removing the mount or activating PostgreSQL.

Commands for an ID-backed store supply the former UUID-based scope as `--legacy-repository`. SQLite migrates existing records and their lifecycle to the numeric scope before opening them. Other existing providers require the [offline migration](../../packages/learning/README.md#rules). Hub review imports retain the original `repositories/<hub-repository-uuid>` source separately from the numeric learning scope. This preserves existing evidence and snapshot identities.

To migrate a non-SQLite Hub store, stop Hub and all older clients that can write it. Run `replica-learning migrate-scope --offline --dir <root>/repositories/<hub-repository-uuid> --repository github.com/repositories/<github-repository-id> --legacy-repository github.com/repositories/<hub-repository-uuid>`. Verify the copied store before removing any source data. The package guide explains how to restore the previous provider for another repository.

In SQLite mode, decision commands use an existing store and never create one implicitly. The first complete review import prepares the store. Hub keeps the latest decision-review snapshot ID, capture time, and content digest in the SQLite store directory. A SQLite checkpoint rename already in progress can finish after the execution lock is lost. With PostgreSQL, Hub keeps that checkpoint in its database and writes it on the connection holding the learning execution lock. It records observations even when training consent is off and stores no review text in the checkpoint.

An ID-less legacy repository remains unavailable for learning. A queued learning run without an ID fails visibly, and decision reconciliation remains pending. Under the learning execution lock, deletion jobs can redact the original UUID-scoped store without making its records available to users. The redaction-only command follows the durable SQLite or PostgreSQL mapping when present and fails closed if ownership is uncertain. Recovery retries failures. It does not assign a GitHub ID or infer ownership from a name.

When combining histories reveals an earlier redaction, the Learnings page tells repository administrators which exports may still contain removed text and which accepted learnings need rebuilding. The migration command also reports these follow-ups, including on retry; `replica-learning status` retains them for later review.

SQLite overwrites removed event text in its database pages and checkpoints its write-ahead log when possible. JSON Lines rewrites its event file but cannot erase old bytes from free disk space. Offline provider migrations leave their original store untouched; operators must separately remove any retained copies, backups, or exports after verifying the migrated data. A provider that cannot safely resolve and redact its legacy data leaves the job pending.

Review snapshot digests include the numeric scope, so a change of GitHub repository identity invalidates a new run or decision-model source pin. A queued learning run from before this change can still use its original snapshot digest. Previously pinned decision-model jobs must be prepared again if their source digest changes; see the [decision-model control plane](decision-model-control-plane.md).

### Local learning mode in a local Hub

For example, after a session in a prototype checkout, open that repository's **Learnings** sidebar link. Accept a suggestion there and the next agent session in the checkout gets the accepted guidance. The agent still handles analysis; Hub does not import its own review comments into the checkout. See [running the local Hub](development.md#start-with-the-real-api) for discovery and setup.

Hub and your agent share the checkout's JSON Lines or SQLite store. If the agent has not saved an ID for the current GitHub origin, start the agent there and reload Hub. A checkout with a local ID keeps it even after adding a remote. Hub does not look up an ID on the agent's behalf. The learning command locks its configuration while saving a decision. If Hub stops before recording the result, it checks the original scope in the same store. If it cannot identify that store, the decision stays pending.

## Command boundary

The runner starts Node.js with the configured CLI entry point, appends `--json`, and gives the child only:

- `PATH`, `HOME`, `LANG`, `LC_ALL`, and `TZ`.
- `COPILOT_GITHUB_TOKEN` only for an explicitly token-backed command.
- `REPLICA_LEARNING_DATABASE_URL` only when Hub explicitly selected PostgreSQL.
- A new private `TMPDIR`.

Hub passes store paths and repository scope as command arguments. It never inherits ambient `REPLICA_LEARNING_*` variables or passes Hub's database, migration, authentication, workload-identity, storage, or other deployment credentials. Standard output is limited to 16 MiB, standard error to 1 MiB, and the default deadline is 60 seconds. A timeout, output overflow, cancellation, or surviving descendant kills the command's process group before Hub removes the temporary directory.

Hub redacts the full database URL, the GitHub token, and database passwords from failure messages and JSON keys and values. A password made only of ASCII letters, digits, or underscores stays intact inside an ASCII name such as `replica-learning`. It is always redacted after a `password`, `passwd`, or `pwd` label, under a JSON key with one of those names, or where it overlaps another credential.

Repository decisions, runs, and redactions use the PostgreSQL advisory-lock primitive for one Hub-wide learning execution at a time and hold the shared repository-authority lock around authority-sensitive package work. Decisions additionally hold a shared session-authority lock from the final live-session check through command exit. Session-ending transactions take only the matching exclusive session lock unless they can also change repository grants, in which case they acquire the repository lock first and the session lock second. A decision that wins keeps both boundaries until its command exits; a competing user-facing authority change returns retryable feedback after a bounded wait. Runs do not hold the session lock, so sign-out and global revocation can proceed during their long work. Runs release the repository lock during labeling, then reacquire it and retry the requester's repository-authority check before consolidation. If that check fails, the run fails, but the labels it already saved stay in the learning store. Keeping those labels is an exception to Hub's [policy for when access ends](backend-architecture.md#when-access-ends). Losing the execution-lock database connection aborts the operation and its command through the shared signal. This preserves the CLI process boundary without moving package policy into Hub.

## Learnings page

The Learnings page lists a repository's learnings under Suggested, Active, and Rejected, with a search box and 25 learnings per page. Rejected also holds retired learnings. Selecting a learning opens its guidance, supporting and conflicting evidence, and decision history in place of the list. Repository administrators accept, edit, reject, and accept again from that view; members see the same view without those actions.

For example, before accepting a rejected suggestion again, an administrator can see which learnings it would replace and read any conflicting evidence. Hub counts sources it cannot display without revealing their text. It does not offer to accept a learning whose wording is unavailable. Edits support the same 4,000-character guidance limit as local learning mode.

Only repository administrators see follow-up instructions that identify private exports.

Repository administrators can open **Settings** in the page header to manage review-comment and Pick & polish note consent. Notes are off until a repository administrator enables them. Connected agents then submit the notes; Hub imports only new notes under the repository's grant and marks the repository due for learning.

Choose **Learnings** in the repository sidebar to see the current UTC year's activity above the list. Select a day to inspect its totals, or switch between comments analyzed, comments categorized, and suggestions. Members see this grid too; private run history and billing stay with repository administrators. In local learning mode the grid reads `.replica/learning/activity.jsonl`. It stays visible even before the first run.

The repository header stays visible while you scroll. On an individual learning it holds the available decisions. On **Learning settings** and **Connect an agent**, use its back arrow to return to Learnings.

The address holds the whole Learnings view state, for example `/repositories/2001/learnings?status=active&q=label&page=2&learning=mem_1`, so the back button and shared links reopen the same view. The page opens on Suggested while any suggestion waits and on Active otherwise. Only an open learning loads its history.

An active learning shows how later Builds did with its wording. Each outcome shows the agent's before and after screenshots next to its result when the repository still allows them. Images load as they scroll into view, and selecting one opens the full image. Earlier versions keep their own outcomes. Hub links scores only to Builds people can open. It hides score text and suggested wording derived from screenshots it can no longer show. When there is a suggested update, compare the highlighted title and guidance, then apply it (with edits if needed) or dismiss it with a reason. The decision timeline follows the evidence. In local learning mode, the detail counts the distinct agent sessions named in its supporting and conflicting evidence; it does not display session IDs or chat text.

## Sharing a learning

Someone who administers both Hub and the source repository can choose **Share across Hub** on eligible active guidance. The source evidence must also permit publication; approval for review or agent instruction alone does not grant that permission. Other hosted repositories see that exact wording as read-only, without its evidence, history, or decision controls. Changing the wording, retiring it, or withdrawing its evidence makes that version unavailable. Agents in receiving repositories do not receive shared learnings. Local checkouts neither share nor receive them.

If a rejected or retired learning has a share from an earlier version, choose **Remove saved share** to withdraw it. The learning stays inactive, even when its wording is unavailable.

Hub reads shared wording after loading the receiving repository's activity. It checks up to four source stores at once within a ten-second read budget. A shared execution lock keeps Hub writers from retiring the version or changing its evidence before the response is sent. If a writer already holds the lock, the page still shows the repository's own learnings. Hub omits wording if its eligibility expires while the page is loading. For direct maintenance of a hosted learning store, stop Hub and its workers before changing it; standalone store commands do not acquire Hub's lock.

## Repository API

The browser contracts are:

- `GET /api/repositories/:repositoryId/learnings`
- `GET /api/repositories/:repositoryId/learnings/settings`
- `PATCH /api/repositories/:repositoryId/learnings/settings` changes one setting at a time: `{ "notes": true }` or `{ "reviewComments": false }`. Retrying a note change after an interrupted save reconciles the grant already recorded in the learning store.
- `POST /api/repositories/:repositoryId/learnings/runs`
- `POST /api/repositories/:repositoryId/learnings/:learningId/decision`
- `GET /api/repositories/:repositoryId/learnings/:learningId/history`
- `POST /api/repositories/:repositoryId/learnings/:learningId/share`

Every signed-in member who can see a repository can read its Learnings page. That includes proposed, accepted, rejected, and retired learnings, their supporting and opposing evidence, and each learning's decision history. Proposals that are withheld, damaged, in conflict, or waiting for identity review are not listed until they can be reviewed safely. Only repository administrators can decide, request runs, see run history, and see Copilot usage. Members get the same response with those permissions off, no runs, and usage left empty.

Deciding and running use the shared repository-administrator boundary. It requires current GitHub admin permission recorded on the active repository grant, an active membership and repository, and the enabled selected GitHub provider. Hub administration remains deployment and security authority and does not grant repository administration. The response projects Hub and repository administration separately so navigation never treats one as the other.

Every read checks the session and repository visibility again after asynchronous store reads before returning data. Short authority transactions retry PostgreSQL serialization and deadlock conflicts within a fixed bound, then return a retryable unavailable response instead of exposing database errors. Every write rereads the live session and repository authority after waits, and the run transaction locks the provider, membership, repository, and grant rows before it records work. Typed denials write security audits containing the membership, repository, operation, and denial reason, never learning content, evidence, decision reasons, or credentials.

The read response lists the ten newest persisted runs and decimal Copilot usage from runs started during the previous 30 days. It resolves every displayed package event against the current repository snapshot and shows the exact imported event body only when the event, episode, comment, Hub origin, and repository all match. Deleted comments remain visible as redacted evidence without text.

The browser decision route supports accept, reject, retire, edit, reinstate, and applying or dismissing an open update. An update decision names its proposal; it cannot change another learning or overwrite a newer version. Accept and reject require the reviewed `reviewDigest`. Edit and reinstate require the exact version `digest` shown in the page, and edit changes the title, the text, or both. Package `stale_review` failures return `409` rather than applying a changed learning. If the repository becomes hidden while a decision runs, Hub returns a generic not-found response instead of exposing package-store failure details. Every decision except accept requires a reason. Hub writes titles, text, and reasons to private temporary files because command-line arguments must not carry review text. Successful and failed package decisions write typed security audits without storing content, evidence, or reasons.

The share route takes `{ "shared": true, "digest": "<reviewed version digest>" }` to share a learning and `{ "shared": false }` to stop sharing it. It requires Hub administration and the source repository's administrator boundary, rechecked in the same transaction that records the change. Sharing a stale version or a learning that is not active and usable by agents returns `409`.

The run endpoint requires a usable Copilot connection. When review imports are on, it captures and digests one complete repeatable-read repository review snapshot. It creates or reuses the repository's active run, records the request in the security audit, and enqueues one idempotent on-demand job. An administrator can promote a queued automatic run into an explicit run; running or already explicit work cannot be replaced. Enqueue failure marks a newly created or promoted run failed.

Operators may opt in to automatic runs with `REPLICA_LEARNING_AUTOMATIC_RUNS=true`. One stable BullMQ schedule discovers due repositories daily at 02:00 UTC. Discovery is a no-op while the saved Copilot connection is unavailable, refused, or no longer owned by an administrator. A review is due when its thread activity differs from the last successful run that actually imported reviews. This comparison does not depend on timestamps: a review committed after capture remains due even if it assigned its timestamps earlier. Newly received notes and unfinished labels or suggestions also make a repository due. A capped run that included notes can continue with notes alone if review learning is now off.

Discovery skips repositories without a GitHub ID and removed or disconnected repositories. Review-comment runs capture the normal complete snapshot before creating a run, so repository removal during discovery is skipped and later review drift becomes the same visible `snapshot_changed` run failure as an explicit request. When only Pick & polish notes are due and review-comment consent is unavailable, Hub schedules note-only work without reading review comments or changing their last successful snapshot. Review-comment work remains due until separately consented. A repository whose latest automatic review-comment run found missing or ended consent stays out of automatic review-comment discovery until a newer explicit administrator run or a newer deployment-wide Copilot consent supersedes that failure; separately consented notes can still run. Turning review-comment learning off also stops future comment imports. The scheduler creates at most one active run per repository and dispatches at most 100 due repositories per sweep, ordered by their least recent run with never-run repositories first. A capture or run-creation failure for one repository is reported and does not block later repositories. Automatic jobs stay on the scheduled queue below maintenance-job priority. Before claiming one under the global learning execution lock, the processor defers to queued or recovered user-requested work on the on-demand queue.

The one-minute recovery sweep re-enqueues queued and interrupted running records on their original queue. Enqueue failures for newly discovered automatic runs are persisted as visible failed runs. Completed run records are retained for 90 days. Hub keeps the latest attempt and success for review-comment runs and note-only runs separately, so a newer note submission cannot erase the last review snapshot. Schedule setup uses one stable scheduler ID, so repeated setup updates the daily schedule instead of duplicating it.

The worker claims a queued run only once under the learning execution lock. Review-comment runs recapture the snapshot and refuse drift before importing with `--redact-deleted`; note-only runs skip review-comment capture and import. An explicit repository-administrator run can establish repository-specific review-comment consent. A scheduled review-comment run reuses that grant or creates one only if the person who gave deployment-wide consent is still a Hub administrator. Both labeling and consolidation use only the grants permitted for this run. A note-only run cannot use stored review comments, even if an old deployment grant remains in the package store.

Each run labels at most 400 comments with at most ten Copilot requests and consolidates at most ten suggestions over the previous 90 days. It records partial label counts and AI-credit usage even when a later request fails. Missing review pages fail a review run but do not block a run limited to delivered notes. A changed snapshot, ended or missing consent, refused credential, or unreadable package result becomes a visible failed run.

Soft deletion queues an idempotent package redaction job after the review transaction commits. The recovery sweep also finds deleted review comments, and every later import uses `--redact-deleted`, so a transient queue failure cannot make a deleted body permanently eligible.

## Agent connections

A coding agent can read a repository's learnings from Hub and report which ones it used. For example, someone working on `github/checkout` opens its Learnings page, chooses **Connect an agent**, and copies this into their agent's MCP settings:

```json
{ "mcpServers": { "replica": { "url": "https://hub.example.com/mcp/repositories/<repository-id>" } } }
```

The configuration holds no credential. The first time the agent calls Hub, it gets a `401` that points to Hub's OAuth discovery document. An agent that supports [MCP authorization](https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization) registers itself, opens `/agents/approve/:authorizationId` in the browser, and waits. The person signs in if needed and approves or cancels. The page shows the address the agent asked Hub to send access to, and warns when that address is not on the person's computer. If they switch accounts in another tab before deciding, Hub asks them to review the request again. Hub then sends the browser back to the agent with a one-time code, and the agent trades the code for tokens.

The agent gets the same tools and instructions as `replica-learning mcp` in the [learning package](../../packages/learning/README.md#connect-an-agent), because Hub loads them from the installed package. Hub supplies the backend:

- `get_guidance`, `list_learnings`, and `get_learning` read only the repository's own accepted instruction learnings. A proposed learning links to its Learnings page, where a person decides.
- `report_usage` records which learnings the agent says it applied in a commit. If `get_guidance` says screenshots are allowed, it can also send before and after PNGs as base64 data, not file paths. The authenticated request limit is 32 MB.
- `submit_session` accepts only Pick & polish notes. Hub stores the notes and the connected person's GitHub login, never the surrounding chat. A repository administrator must enable note learning in **Learning settings** first.

Every request acts for the person who approved the connection. Hub rechecks their sign-in, membership, provider, and repository access before and after each command, so ending the person's sessions or removing their access stops the agent too. Agent commands take the same lock as other learning work, so they run one at a time and an agent that arrives while Hub is busy is asked to try again. A connection works for any repository the person can read, which is why the list is kept per person. People review and revoke their agents on the same page, and an agent can give up its own access through `/revoke`. Approving and revoking write security audits.

Tokens use the same lifetimes as Canvas connections. An approval request expires after 10 minutes. Access tokens last seven days, refresh tokens rotate on use, and a connection unused for 30 days ends. Hub stores only digests of codes and tokens.

Every agent is a public OAuth client that relies on PKCE, because agents run on people's machines and cannot keep a secret. Authorization follows these rules:

- When the agent trades its code for tokens, it must send the same redirect address it used to start authorization.
- The approving browser session must still be active when the agent trades its code.
- A refresh token works only while the person's Hub access holds. A refused refresh leaves the connection unchanged.
- Hub checks stored redirect addresses again before using them, so a client registered under an older policy cannot authorize with a disallowed address.

An agent can register these redirect addresses, none with a fragment:

- HTTPS addresses.
- Loopback HTTP addresses on `127.0.0.1`, `[::1]`, or `localhost`.
- Addresses using the GitHub Copilot app's `github-app:` scheme or Cursor's `cursor:` scheme.

VS Code and the Copilot CLI register loopback addresses, and VS Code also registers its `vscode.dev` HTTPS redirects.

An unapproved agent has 10 minutes after registration to start authorization. An approval already in progress keeps its own deadline; opening another approval page does not renew the registration. Hub allows at most 100 pending registrations within its 10,000-client total. A pending registration counts until a person approves it or Hub reclaims it. A new registration clears expired unused clients and, after 30 days, old clients with no live authorization or connection. An active connection is not evicted to make room.

The OAuth endpoints are `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource/mcp`, `/register`, `/authorize`, `/token`, and `/revoke`. The browser endpoints are:

- `GET /api/agent-connections/authorizations/:authorizationId`
- `POST /api/agent-connections/authorizations/:authorizationId/approve` and `/cancel`
- `GET /api/agent-connections`
- `DELETE /api/agent-connections/:connectionId`

The MCP endpoint accepts `POST` only and needs `HUB_APPLICATION_ORIGIN` and the learning package. Hub-hosted MCP connections require GitHub repositories. Local repositories use the checkout's MCP server in local learning mode instead.

## Applied learnings on a Build

For example, an agent reports applying “Label every form field” in a checkout prototype. Open the successful Build for that commit and choose **More actions → Applied learnings** to see the reported version and any permitted before and after screenshots. Each image loads as it scrolls into view, and selecting one opens the full image. This is the agent’s report, not independent verification. A slow or unavailable report never blocks the Build.

Hub matches the full commit SHA. A report that names a prototype appears only there; a report without a prototype can appear on other Builds of the same commit in the repository. Hub serves screenshots only to current repository readers while the original screenshot grant remains active. An image that Hub stops serving while the dialog is open shows that it is no longer available.

The browser reads `GET /api/repositories/:repositoryId/learnings/applied?prototype=<id>&commit=<sha>` and, for authorized images, `GET /api/repositories/:repositoryId/learnings/screenshots/:sha256`.

If a report arrives before the Build succeeds, Hub waits up to 30 days after the latest report for that repository and commit. A successful Build keeps the score request eligible even if evaluations are waiting for budget.

## Automated evaluations

For example, a Hub administrator sets a shared monthly budget of 100 credits, and a repository administrator opens **Learnings → Settings** and turns on **Evaluate** for their repository. Neither action enables learning from review comments or Pick & polish notes. Those source settings remain independent; Hub does not grant consent to evaluate chats.

Only a Hub administrator can change the shared budget (0 to 1,000,000 credits). Hub counts score attempts and suggested-update checks finished in the current UTC month. Zero or an exhausted budget pauses evaluations before the next paid attempt; the last attempt can take spending over the limit. Only a repository administrator can enable evaluations or allow screenshots. Allowing screenshots requires evaluations and private artifact storage for uploads. Turning off screenshots or evaluations hides those images immediately; background jobs remove their stored copies. Turning screenshots back on creates a new grant, not access to old images.

After an agent reports usage and a successful Build exists for that commit, a worker checks the repository, consent, Copilot connection and budget. It can score eligible guidance and currently consented screenshots. It omits the commit diff unless the learning store separately permits session evaluation without a time restriction. Resolving one’s own review thread can confirm a later successful Build when the repository allows review feedback. A day after the first new review thread or reply about a Build, Hub scores that Build's applied learnings once more with the review threads about it. These are threads on that Build or the one before it, and older threads that got replies while it was the newest Build. Copilot sees their comments, replies, resolution history, and reaction counts. A reply counts toward the newest successful Build since its thread's Build, and replies and resolution changes made after the next Build started are left out. Only a learning's newest score of a Build counts toward suggested updates, so each re-score includes both the reviewer's confirmation and the review threads when there are any. Before each re-score that reads threads, Hub copies the newest review comments into the learning store using review-comment consent the repository already gave, and skips the review score when there is none. If the copy fails, Hub logs why and tries again an hour later, until a day after the score was due. A reviewer-confirmed score waits for that retry too; once no retry is left, it is scored without the threads. Scores flag learnings for a daily suggested-update check; an administrator still decides whether any new wording reaches agents.

The page reads `GET /api/repositories/:repositoryId/learnings/evaluations`. A Hub administrator who does not administer this repository sees only the shared limit and usage, not the repository's settings or who changed them. The page sends repository evaluation choices to `PATCH /api/repositories/:repositoryId/learnings/evaluations` and the shared limit to `PATCH /api/learnings/evaluation-budget`. Both return only a save notice. Review-comment and note changes still use the separate source-settings endpoint.

## Configuration

| Variable | Contract |
| --- | --- |
| `REPLICA_COPILOT_AUTHENTICATION` | Explicit provider: `github-app-installation` for organization billing, or `ambient-cli` / `environment-token` for local and compatibility use. There is no default or fallback. |
| `GITHUB_APP_ID` | Stable GitHub App ID used by `github-app-installation`. This is the same Hub App integration identity, not a separate personal App. |
| `GITHUB_APP_PRIVATE_KEY_BASE64`, `GITHUB_APP_PRIVATE_KEY` | The App signing key as base64 or a PEM override. The signer remains replaceable in code for future governed runtime composition. |
| `REPLICA_COPILOT_GITHUB_ORGANIZATION` | Organization billed for Copilot requests and shown in status and security audits. |
| `REPLICA_COPILOT_GITHUB_INSTALLATION_ID` | Numeric installation ID for that organization. |
| `REPLICA_COPILOT_TOKEN` | Required only with `environment-token`; used only for Copilot-backed package commands. Usage is attributed to the GitHub identity represented by this credential. |
| `REPLICA_LEARNING_ROOT` | Private learning-store root. Defaults to `storage/learning`. |
| `REPLICA_LEARNING_DATABASE_URL` | Optional protected URL for the separate learning runtime login. When set, Hub uses PostgreSQL. |
| `REPLICA_LEARNING_CLI` | Optional package CLI path. Source development defaults to `../packages/learning/bin/replica-learning.mjs` from `hub/`; the image sets `/opt/replica/learning/bin/replica-learning.mjs`. |
| `REPLICA_LEARNING_NODE` | Optional Node.js executable. Defaults to the running Node.js executable. |
| `REPLICA_LEARNING_AUTOMATIC_RUNS` | Optional `true` / `false` switch. Defaults to `false`. When enabled, due repositories are discovered daily at 02:00 UTC, but no runs are created unless the saved Copilot connection is usable. |
| `REPLICA_LEARNING_REVIEW_COMMENT_CONSENT` | Optional `true` / `false` switch. Defaults to `false`. When `true`, a Hub administrator's next Copilot connection records deployment-wide consent for review-comment learning. Otherwise, each repository without an active repository-specific grant needs a repository administrator's first run request. |

The environment-token mode may obtain its secret through a platform secret reference, but the learning child receives only the allowlisted values above. The GitHub App provider supplies a fresh credential for each command without changing that process boundary, so short-lived credentials are never durable connection identity. Organization Copilot model policy, budget controls, and installation revocation continue to apply to every request.

## Current limits

GitHub is the only repository-authority provider in this version; Entra, local sessions, and Hub administrator assignments do not synthesize repository administration. Automatic discovery is deployment-wide rather than configurable per repository. To use review comments, a scheduled run needs an active repository-specific grant or a Hub administrator's active deployment-wide consent. Note-only runs need neither form of review-comment consent. The package remains authoritative for consent, evidence eligibility, lifecycle, recall, and redaction.
