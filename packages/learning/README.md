# Replica learning

`@github/replica-learning` lets Replica learn from review evidence without training a model. It owns the version 1 learning contracts, the memory provider interface, built-in SQLite, PostgreSQL, JSON Lines, and in-memory providers, two reference consolidators, a conformance suite, and the `replica-learning` command. It also prepares training for a team that chooses to post-train a [decision model](#decision-model). It isn't published to npm yet, so run it from a Replica checkout with a Node.js version matching `engines.node` in [package.json](package.json).

The design and its trade-offs are in [ADR 0001](../../docs/adr/0001-learning-extension-architecture.md), and the decision model's in [ADR 0002](../../docs/adr/0002-decision-model-and-rl-environment.md).

## What the first loop does

The package turns feedback into guidance that a person approved. The feedback can be saved Hub review comments or, when you work alone, your own chats with a coding agent. Its CLI and providers work independently. [Hub](../../hub/README.md) captures complete repository review snapshots and runs the explicit learning loop through this command boundary.

1. A person records consent for named purposes, such as review and instruction.
2. A host imports one complete snapshot of a repository's comments. Each review thread becomes an episode pinned to its prototype and to the Build the reviewer commented on.
3. A labeler, Copilot by default, labels design themes. A consolidator proposes the themes that recur in at least two threads or agent sessions. When you work alone, one session is enough.
4. A person accepts, edits, or rejects each proposal against the digest they reviewed.
5. Agents recall the accepted learnings when they build the next prototype.

Nothing is accepted automatically. Nothing is published or used for training without a grant for that purpose. No model weights change.

## Try it

The quickest way to try learning is local learning mode: connect it to a prototype you're working on and give feedback in chat as usual. You can ask your agent to do this, or run it yourself:

```sh
cd <replica-checkout>/packages/learning
npm ci
cd <prototype-checkout>
node <replica-checkout>/packages/learning/bin/replica-learning.mjs setup
```

Then start Copilot CLI with the command `setup` prints. [Connect an agent](#connect-an-agent) explains what happens next.

## Run it yourself

To run the commands in a prototype checkout, which keeps its data under `.replica/learning/`, use Node:

```sh
node <replica-checkout>/packages/learning/bin/replica-learning.mjs doctor
```

| Command | What it does |
| --- | --- |
| `doctor` | Shows the scope, the provider, where data goes, and why each was chosen |
| `migrate` | Sets up the package-owned PostgreSQL schema using a privileged environment-supplied URL |
| `import-sqlite --offline` | Copies a stopped Hub SQLite store and its migration mappings into PostgreSQL |
| `grants add`, `grants list`, `grants withdraw` | Records, lists, and ends consent for purposes |
| `redact <event-id>` | Removes a review comment's or agent session event's text when a person asks: every version and its labels |
| `redact --comment <hub-comment-id>` | Removes the same text for a Hub comment named by its Hub ID. It imports and labels nothing and needs no active grant. `--reason` defaults to the comment being deleted at its source. `removed` in the `--json` output counts the events whose text it removed, 0 when none was left. It waits for imports and labeling of the same store to finish |
| `import hub-comments <log.json>` | Imports a logged snapshot from the canvas comment actions. `--redact-deleted` also removes the text of comments the snapshot shows as deleted |
| `import agent-session <session.json>` | Stores one coding agent session as evidence: the user and agent messages in order, and its outcome. It skips the task, tool calls, and tool output, removes well-known secrets such as tokens and private keys, and keeps at most 10,000 characters of each message. Sending the same `sessionId` again adds new messages and updates changed ones, but never restores a removed message. Optional `pickAndPolishNotes` stores each Pick & polish note as its own episode under the same grant. Needs `--actor agent:<name>` and a grant that names `agent_session` |
| `label` | Labels, with Copilot or the configured labeler, each comment it has not been asked about, and reports what it cost. `--relabel` asks about existing comments again and supersedes this labeler's earlier judgments. `--since` skips older comments, and `--max-requests` stops after that many labeler requests |
| `label <labels.json>` | Records theme labels someone else wrote |
| `copilot status` | Shows whether Copilot answers here, as whom, and with which models |
| `consolidate --from <time> --to <time>` | Stores proposals and says whether the window's evidence is complete. `--max` caps the new or changed proposals one run stores, 10 by default. A proposal already stored unchanged and still undecided does not count, so later runs reach the themes past the cap, and neither does a proposal the store refuses. `overBudget` in the `--json` output counts the proposals the cap held back |
| `memories`, `show <id>` | Lists learnings and shows one with its evidence and digests |
| `memories --purpose publication --json` | Includes `reviewBefore`, the earliest upcoming time when a grant or learning in this scope may change eligibility, or `null` if there is none. A publishing host must still guard against writes and skip or recheck wording when the deadline passes. |
| `accept`, `reject`, `retire`, `edit`, `reinstate`, `supersede` | Records a person's decision |
| `recall --task <text>` | Prints the accepted learnings for the next run. `--task-file -` reads the task from standard input instead, which keeps a person's prompt out of the process list. `--session-id` and `--session-label` name the agent session asking. Each recall stores a guidance record and the exact text of each learning it gave, so a later report can name them. `--preview --by github:<login>` shows a person the same text without recording a use. Only a person can preview, so an agent never reads learnings without an audit entry. A host such as Hub adds learnings other repositories shared to a preview with `--shared-file`, a JSON list of their accepted records read from their own stores. Recall refuses a damaged, unaccepted, or same-repository record. It leaves out a shared learning whose ID matches one of the repository's own, and keeps one copy of an ID that two sources share. A recall that stores deliveries refuses shared learnings, because a stored copy would outlive the source's deletion |
| `report-usage <report.json>` | Records which recalled learnings an agent says it used for a commit. The report names its own `reportId`, so sending it again stores nothing new. Each used learning names the `deliveryId` recall gave it, and may add a before and an after screenshot as a PNG file beside the report. Only each screenshot's digest is recorded; in a local store the bytes are kept under `evidence/` in the learning data directory. A hosted store keeps no bytes. Either way, screenshots are accepted only with `--grant <id>`, an active grant for `evaluation` that lists the `agent_screenshots` source. A report is the agent's claim, never a verified result |
| `usage --commit <sha>` | Lists the usage reports for one full commit SHA. Each used learning names its ID, the version the agent received, its title and text, and the digest, capture details, and consent grant of any before and after screenshot. Title and text are empty once the learning's evidence no longer allows review. A host uses it to show what was applied in the Build made from that commit |
| `score <used-learning-id> --operation-id <uuid>` | Asks Copilot how efficiently one used learning helped, from 1 to 4, and whether the agent followed it, then keeps the score. See [Score applied learnings](#score-applied-learnings) |
| `outcomes <memory-id>` | Lists how agents' uses of one learning were scored, in stored order. Each outcome names the version the agent received, the commit it reported, the efficiency from 1 to 4, whether the agent followed the learning, the evaluator's reasoning, and any before and after screenshot. Scores of a version whose evidence no longer permits review are left out |
| `propose-update <memory-id>` | Suggests new wording for an accepted learning when scored uses keep showing the same issue. See [Suggest learning updates](#suggest-learning-updates) |
| `updates <memory-id>` | Lists a learning's suggested updates, oldest first, each `open`, `applied`, `dismissed`, or `stale` |
| `apply-update <proposal-id> --operation-id <uuid>`, `dismiss-update <proposal-id> [--operation-id <uuid>]` | Records a person's decision on a suggested update. `apply-update` makes the suggested wording, or the person's edit of it from `--title-file` and `--content-file`, the learning's next version |
| `operation-status <memory-id> --operation-id <uuid> [--dismissal <proposal-id>]` | Checks whether that exact decision was saved without returning private wording. A dismissal has its own receipt rather than a new learning version. |
| `delete <memory-id> --reason <text>` | Removes a learning for good: every version, the records of its deliveries and use, their screenshots, and its suggested updates. A learning that is part of a replacement, or that a stored proposal would replace, cannot be deleted; retire it instead |
| `expire-guidance [--days <n>]` | Removes guidance records older than `--days`, 365 by default, that no usage report names |
| `delete-repository --confirm <owner/name>` | Removes every record this repository's store holds, including its audit trail. Stop other operations on the repository first. Naming the repository again guards against deleting the wrong store. The local screenshot store also removes images left by failed reports. Images that another repository sharing the data directory still uses are kept. Copies outside the store, such as exports, are not touched |
| `analyze [--commit <sha>] [--max-requests <n>]` | Does what Hub's daily learning job does for one checkout: `label` new comments, then `consolidate` the last 90 days. With `--commit`, it also scores each learning an agent reported using in that commit and runs `propose-update` for them. Scoring and drafting send at most `--max-requests` Copilot requests per run (default 10), and the next run picks up the rest. It uses Hub's caps, keeps going when a step fails, and lets only one run work at a time. `mcp` starts it for you |
| `mcp` | Serves the learning tools to a coding agent over standard input and output, as [Connect an agent](#connect-an-agent) describes |
| `export --purpose <p>` | Writes a bundle of what that purpose may use; `--learnings-only` leaves out episodes and their comments, and `--preview` prepares a temporary copy without recording an export or export audit |
| `decision models` | Lists the base models suggested for a decision model, with their sizes and licenses |
| `decision questions --by github:<login>` | Prints the questions a decision model answers about a screenshot, whether training consent is recorded, and, with `--preview`, `eligibleUntil`: the earliest upcoming time a learning or instruction grant may change which learnings apply. `--preview` shows the named person the questions without recording a use |
| `decision taskset --export <file> --builds <file> --out <dir>` | Writes labeled tasks from a training export and the Builds' screenshots, as [Decision model](#decision-model) describes |
| `status`, `verify` | Reports counts and anything that needs attention, and re-checks every record |

Add `--json` to any command for machine output.

An agent session file for `import agent-session` looks like this. Only `sessionId` and `messages` are required. Each message's `role` is `user`, `agent`, or `tool`, and `outcome.status` is `success`, `failure`, `partial`, or `unknown`. `task` is checked but not stored, because it can't be removed like a message; send it as the first user message when it should count. A message is identified by its place in `messages`, counting tool messages, so keep earlier messages in place when sending a session again. A resent message must keep its `user` and `at`. Undated messages, outcomes, and Pick & polish notes need a grant without an evidence time limit; otherwise include each message's original `at`. Every kept dated message must fall within a named grant's evidence time limit, or the import is refused. The importer chooses a covering subset of at most 20 grants; it refuses if more are needed. To send more than 5,000 messages, send chunks with the same `sessionId` and set `messageOffset` to the number of messages before each chunk, including tool messages. Resend a chunk if its messages change.

`pickAndPolishNotes` takes the `notes` array returned by the Replica canvas's successful `improvement_results` action unchanged. That response includes the confirmed Copilot replies, which are not part of the earlier immutable `improvement_batch`. Learning keeps each note's request, follow-ups, Copilot's replies, and the page and element it points at. A note is identified by its `localId` and each reply by its `id`, so sending a note again adds only new replies.

```json
{
  "sessionId": "2f6c1e9a",
  "task": "Build the checkout form.",
  "user": "github:ana-designer",
  "messages": [
    { "role": "user", "text": "Keep the labels above the fields.", "at": "2026-10-02T09:00:00Z" },
    { "role": "agent", "text": "Moved the labels above the fields." }
  ],
  "outcome": { "status": "success", "summary": "The form is done." }
}
```

To report use, run recall once with `--json` and keep its output. `guidanceId` names the recall and each entry in `memories` carries its `deliveryId`. A second recall gives new IDs, so report against the recall the agent actually read. Then write `report.json` beside any screenshots and send it with `report-usage report.json --actor agent:<name>`. Only `reportId`, `guidanceIds`, and `commitSha` are required. A screenshot names a PNG `file` in the report's directory, which must not be a link to another file, or carries its bytes as base64 `data`, with the `route`, `viewport`, `theme`, and `capturedAt` it was taken with. These checks stop a wrong or crafted path, but not a process that renames folders under the report while the command runs, so keep the report's directory away from other accounts. A report with screenshots names the screenshot consent grant with `--grant`; without an active grant the report is refused, so the agent can send it again without screenshots. In a hosted store, the host saves the bytes itself.

```json
{
  "reportId": "checkout-form-1",
  "guidanceIds": ["<guidanceId from recall>"],
  "commitSha": "0123456789abcdef0123456789abcdef01234567",
  "used": [
    {
      "deliveryId": "<deliveryId from recall>",
      "after": {
        "file": "after.png",
        "route": "/checkout",
        "viewport": { "width": 1280, "height": 800 },
        "theme": "light",
        "capturedAt": "2026-10-02T09:30:00Z"
      }
    }
  ]
}
```

`observations --purpose review --event <id> --event <id> --json` reads only the named events and their containing episodes. Pass at most 100 IDs per call, batching larger evidence lists instead of exporting the whole store. Missing IDs and events that consent, retraction, or redaction withholds are omitted, with no unrelated events or episodes returned. Other observation filters intersect the selection. In the API, `queryObservations(context, { purpose: "review", eventIds: [] })` returns empty `episodes` and `events`; omitting `eventIds`, or all CLI `--event` flags, preserves the unfiltered behavior.

## Connect an agent

`replica-learning mcp` lets a coding agent ask for guidance and report back on its own, without a person running `recall` and `report-usage`. It speaks [MCP](https://modelcontextprotocol.io) over standard input and output and needs no Replica sign-in. Its background processes use temporary loopback ports to coordinate with local servers. Run `npm ci` in `packages/learning` first, because the MCP SDK is an optional dependency.

The quickest way to try it, or to let your agent set it up, is to run `setup` in the prototype checkout:

```sh
node <replica-checkout>/packages/learning/bin/replica-learning.mjs setup
```

It adds `.replica/` to `.gitignore` when Git doesn't already ignore it. It then writes a private MCP config to `.replica/learning-mcp.json` with this machine's paths, and prints the command that starts Copilot CLI with it: `copilot --additional-mcp-config @.replica/learning-mcp.json --allow-all-mcp-server-instructions`. Running it again is safe. Pass `--actor agent:<name>` to name a different agent.

The checkout doesn't need a GitHub repository. Without a GitHub `origin`, setup saves a random local ID in `.replica/learning/config.json`, and learnings stay with that ID even if you add a GitHub `origin` later. Setup also gives a new store JSON Lines storage, so a Hub running in a local container can share it. A store that already holds SQLite data keeps SQLite.

To set it up by hand instead, first run `setup` once if the checkout has no GitHub `origin`, so it creates the local repository ID. Then save this as `.replica/learning-mcp.json` in the prototype checkout, using your own paths:

```json
{
  "mcpServers": {
    "replica-learning": {
      "type": "local",
      "command": "node",
      "args": ["<replica-checkout>/packages/learning/bin/replica-learning.mjs", "mcp", "--actor", "agent:copilot-cli"],
      "cwd": "<prototype-checkout>"
    }
  }
}
```

Learning keeps your chats in `.replica/`, and it refuses to save them while Git would commit them. Prototypes made from the Replica starter already ignore `.replica/`. In other repositories, add it to `.gitignore`.

Then start Copilot CLI in the prototype checkout with `copilot --additional-mcp-config @.replica/learning-mcp.json --allow-all-mcp-server-instructions`. The config holds this machine's paths and points the server at one checkout, so keep it in that checkout's `.replica/` rather than in a shared `.mcp.json` or your user-wide `~/.copilot/mcp-config.json`.

After that, you don't run any `replica-learning` commands. You prototype and give feedback in the chat as usual:

1. The agent submits the conversation after each request you make, so you never need to end a session. The first time it does, Copilot CLI shows you a form asking whether this repository may learn from your chats. Your answer is recorded as your consent with your GitHub login. The agent never sees or fills in the form. If you decline, it doesn't ask again until a new session. Pick & polish notes from the Replica canvas count too. After Fix all finishes, the canvas returns the notes with confirmed Copilot replies, and the agent passes those notes with the conversation. The local server imports long conversations, note batches, and note threads in chunks under the same session, preserving message positions and reply IDs. Each note is kept with its follow-ups and Copilot's replies, like a review thread in Hub.
2. Before asking, the form shows where the provider stores data and which processors and destinations are configured. By default, labeling sends feedback to GitHub Copilot and recurrence consolidation runs locally. A custom processor with an unknown destination requires a grant added explicitly after review. A custom provider must declare its storage destination before the server can ask for chat consent. Local SQLite and JSON Lines stores can keep screenshots when you consent; other local providers cannot.
3. After each session that adds messages and each usage report, the server queues detached `analyze` work. New submissions share a pending run, and the worker continues through capped batches even if the MCP server exits. Automatic worker starts, analysis runs, and scheduler starts each have a shared limit of one start every 10 seconds and 60 starts per hour for the learning data directory. When a worker slot is unavailable, a background scheduler shared on that host waits for it so the submission can return. If the scheduler stops, a later MCP server on the same host with the same environment and grant scope resumes its queued work. Long threads are sent in bounded sections with nearby context. It finds feedback in your chats and suggests it as a learning, using your Copilot sign-in and usage. Working alone, one chat is enough; Hub waits until feedback repeats in two threads. Output goes to `.replica/learning/analysis.log`, and each run's summary goes to `.replica/learning/activity.jsonl`.
4. When `submit_session` or `get_guidance` reports that suggestions are waiting, the agent tells you how many and asks whether you want to review them. It offers again only if the waiting count increases. Clients that support forms show each suggestion in Copilot CLI, where you can accept it, edit it, reject it, or leave it for later. Other clients give the agent commands to share with you.
5. Accepted learnings reach the agent through `get_guidance` for later requests.

Choose Decide later to move straight to the next suggestion. To accept, you can edit the wording and confirm your GitHub login. To reject, give a reason and confirm your login. Closing the follow-up form leaves the suggestion undecided. Suggested updates also ask for a reason when you decide.

Consent and decisions use [MCP elicitation](https://modelcontextprotocol.io/specification/2025-06-18/client/elicitation), so they need a client that can show forms. Without one, `submit_session` refuses until a person adds a grant with `grants add`, and `get_learning` gives the commands a person runs instead. `review_learnings` also returns decision commands when forms are unavailable. Start the server with `--grant <grant-id>` to limit every read, decision, and analysis run to those grants, or with `--manual` to run `analyze` yourself. Grants must cover the times of the submitted evidence; if an explicit grant list does not, the server refuses the submission. MCP reopens the configured provider for each tool call, and background analysis runs in its own process, so it needs a persistent provider; the in-memory provider is for isolated operations such as tests. Restart Copilot after changing the checkout's GitHub origin; the running server refuses calls that would use a different repository.

The agent gets these tools:

| Tool | What it does |
| --- | --- |
| `get_guidance` | Returns the framed text `recall` gives for a task, with a `guidanceId` and each learning's `id` and `deliveryId` |
| `report_usage` | Records which delivered learnings a commit applied, like `report-usage`. A screenshot names a PNG file inside the directory the server runs in, or carries base64 `data`. The local server refuses screenshots unless someone agreed to let Copilot see them |
| `submit_session` | Stores the session's user and agent messages and its outcome, like `import agent-session`, including its position rules and optional Pick & polish notes. The local server asks the agent to send the whole conversation again after each request, and only new or changed messages are stored. It also reports how many suggestions wait for a decision. The local server uses the active grants for `agent_session`, asks the person when there are none, and refuses when they decline |
| `list_learnings`, `get_learning` | Return learning IDs and states without learning text. Use `get_guidance` to deliver accepted text with an audit record. For a proposed learning, `get_learning` gives the exact `accept` and `reject` commands a person can run in the same store |
| `review_learnings` | Shows suggestions and updates in a person-only form when supported and records their choices. Without form support, it returns commands for the agent to share with you. `submit_session` and `get_guidance` report how many wait so the agent knows when to offer it |

The server tells the agent when to call each tool. Known `LearningError` codes produce safe, fixed messages; unknown codes and other failures produce a generic message. Original error details are never sent to the agent. The local CLI writes a generic notice to standard error, and hosts can receive original errors through `onError` for their own diagnostics. Copilot CLI passes a server's instructions to the model only when the server is allowlisted or you start it with `--allow-all-mcp-server-instructions`, so the recommended command includes that flag. The flag applies to every MCP server in the session. The tool descriptions also repeat what matters for clients that leave the instructions out. The agent acts as `--actor`, `agent:mcp` by default. It can never accept, reject, edit, or delete a learning, or agree to learning for anyone.

Hosts such as Hub can serve the same tools by importing `createLearningMcpServer` from `@github/replica-learning/mcp` and passing their own backend. The tools and their wording then stay the same everywhere. `review_learnings` is served only when the backend has `reviewLearnings`, because a host like Hub has people decide on its own pages. The module also exports `LearningError`; throwing it from the backend gives the agent a safe summary for known codes, while `onError` receives the original error for host-side diagnostics.

## Rules

- In a checkout, `origin` names a GitHub repository. The command looks up its numeric ID with the person's GitHub CLI sign-in and saves it in the local config, so later commands use `github.com/repositories/<id>` without a network request. If the remote changes, the command looks up the new repository; if it cannot look up an uncached ID, it stops instead of guessing. A host such as Hub names the same scope with `--repository github.com/repositories/<id>` and the store with `--dir`; if that directory is inside a checkout, Git must ignore it. The scope is asserted by whoever runs the command, not checked repository access, so a host checks access before it runs one. Every record carries its scope, and a store reads and writes only records in the caller's scope. Output never shows a user name or password from the remote URL.
- To migrate an existing checkout, stop all clients using the store, confirm the old repository name belongs to the current GitHub repository, and run `replica-learning migrate-scope --offline`. If the repository was renamed before the upgrade, add `--legacy-repository github.com/old-owner/old-name`. Repeat the command with each confirmed historical name if the same store contains more than one. A custom provider that cannot enumerate old scopes requires the old name explicitly. For a new empty custom store, run `replica-learning migrate-scope --offline --empty` instead; it keeps the configured provider. SQLite moves each history in one transaction and refuses old-scope writes. For JSON Lines and custom providers, the command verifies and copies this repository's history into a new SQLite file, then selects it in the local config. It leaves the original store untouched; verify the new store before removing any old data, which may still contain private or later-redacted text. If the original provider held other repositories, their data remains there: restore `memory.provider` from `memory.migration.sourceProvider` and remove `memory.migration` before migrating another repository. Do not run older clients against the original store after copying it; their writes would not appear in the new store.
- Histories of the same Hub review thread retain their records and share redaction, retraction, and consent checks. Matching snapshots retain both original collection records. Migration refuses conflicting comment versions or different contents under the same snapshot ID without changing either history.
- When merging histories reveals a redaction, the command reports affected exports and accepted learnings on migration and retry. Other local store commands also warn on standard error after automatic migration. Follow up on each export and rebuild the affected learnings. `replica-learning status` retains this information for later review. `replica-learning status --follow-ups` lists only these follow-ups and skips re-checking every record, so it stays fast on large stores.
- The purposes are review, instruction, evaluation, analytics, training, and publication. Permission for one never implies another. A grant names its purposes and sources, and optionally the range of evidence times it covers. It covers a comment when it names the comment's source and its range contains the time the comment was written. A label counts only while the comment it judges does.
- Withdrawing a purpose takes effect at once. Evidence stops serving that purpose, learnings built on it stop being recalled, and the command lists earlier exports that already copied it so their owners can be asked to delete it. A learning depends on its counterevidence too: it is used only while both the evidence and the contradictions a reviewer saw permit the purpose.
- Evidence is append-only. An edited comment adds a version that supersedes the old one. A thread that someone resolves or reopens adds a status change, and so does a thread resolved again since the last import. A deleted comment adds a retraction that removes the earlier versions, and labels on them, from every purpose. Nothing is rewritten, with one exception the contract allows: a provider may remove an event's payload and record why in `redaction`. The event's digest still verifies, and a redacted event is never evidence. Labels and retractions name the event they apply to in `parentEventId`, which must match the payload and which the digest covers, so redacting one never loses its target and a redacted retraction still retracts.
- `redact` uses that exception when a person asks to remove a comment, for example its author. Every version of the comment and every label on them lose their text, keep their IDs and digests, and stop serving every purpose. Other comments, replies included, keep theirs. Versions are found by their edit links inside the thread and by their Hub comment ID, and a stored history that links the comment to another comment, or out of its thread, is refused with nothing removed. The command needs a reason, records who asked, and lists the accepted learnings that need rebuilding and the exports to follow up, including learnings-only exports of a learning that cites the comment. Each removed event's redaction note says who removed it, when, and why, and on a comment version it keeps the Hub comment ID, so the comment's other versions can still be found once the text is gone. A provider refuses a note that names a different comment. Each removal gets one audit entry built from that note. If the command fails part way, run it again: it finishes the removal, adds only the missing audit entries, and reports the same follow-ups. Two people removing the same comment at once each remove some versions, and every removal is audited once. A learning built on the comment is never shown, recalled, or exported again, because its evidence is gone, but its stored text, which may paraphrase the comment, is not rewritten; retire or replace it. Each event keeps its `payloadDigest`, so someone who guesses a very short comment's exact text and fields could confirm the guess. Importing the same snapshot again does not bring the text back, because the store already holds those events; an edit made later on Hub arrives as new text. Files outside the store, such as snapshots saved for import, keep the text until someone deletes them. It needs a provider with the `observation.redact` capability, which the built-in providers have.
- A deleted comment keeps its text in the store unless the host asks otherwise. A host that erases deleted comments imports with `--redact-deleted`. After recording the import, it removes the text of every comment the snapshot shows as deleted, and of the labels on it, the same way `redact` does, and records the importer as the one who removed it. It reports the learnings that need rebuilding and the exports to follow up. If the removal fails part way, the next such import finishes it. A host can instead remove one deleted comment with `redact --comment <hub-comment-id> --by <person>`, naming the person who deleted it. It removes the text the same way without an import, so it needs no active grant and stores no other comment. It removes nothing, and succeeds, when the store holds no text of that comment, so the host can run it again after a failure, or for a comment it never collected.
- Redaction must not overlap an import or labeling operation in the same store. Each reads the comment's events, then removes their text. Text that an import or a label stores in between stays, and `verify` does not report it. For a comment deleted at its source, later imports must also show it as deleted and use `--redact-deleted`, which removes what stayed. The local CLI waits for in-flight imports and labeling before redacting; other hosts must serialize these operations themselves because the store does not provide a host-level execution lock.
- Evidence references must resolve to stored events inside the episode they name. The store rebuilds each reference's source pin, time, and author from storage and refuses a proposal that states different ones.
- A learning may have a short title. Its `contentDigest` identifies the learning itself, including its title when present; historical untitled digests stay unchanged. `reviewDigest` covers everything a reviewer is shown, including support, dissent, and rationale. Accepting or rejecting requires the `reviewDigest` the person reviewed. Editing or reinstating requires the exact version's `digest`, so an intervening decision makes an older review stale. An acceptance may edit the proposed text and replaces only the learnings the reviewed lifecycle names. A person can later edit an accepted title or text with a reason; this creates a new approved version. A person can reinstate a rejected or retired learning with a reason only while its evidence and counterevidence still permit instruction. The earlier decisions remain in history.
- Only a person decides. Granting, withdrawing, accepting, editing, rejecting, retiring, superseding, and exporting require a human principal, and the contracts require a human on every approval. The local command cannot authenticate people, so it marks those identities as asserted.
- Every change has an audit entry. The store writes each grant, withdrawal, learning version, and export in one provider write with the audit entry that records it, and an import writes its episodes, events, collection, and audit entries in one provider write, so a crash or an error never leaves one without the other. `verify` reports any episode, event, grant, withdrawal, collection, export, or learning version that no audit entry records, and any audit entry that names a record the store does not hold. It also reports a redaction whose audit entry is missing, so an interrupted removal can be retried even though the event's original digest and import receipt still match.
- Supersession lives on the replacement. An accepted learning lists what it replaces in `supersedes`, and the replaced learnings keep their own state while showing as superseded. A learning records what it replaces once: when it is accepted, or with one later `supersede` if it was accepted without replacing anything. To replace more, propose a merge. A learning that a replacement already claimed cannot be replaced again. A replacement must be a learning recall uses at that moment: one that has expired, does not apply yet, or has evidence that no longer permits instruction cannot replace another, because recall would then use neither. When replacements race, readers take them in the order they were made and apply each one whole or not at all. A replacement that names any learning already claimed, or was itself replaced first, replaces nothing and is marked conflicted, so a losing merge never removes a learning it did not win and reciprocal replacements cannot hide both learnings. A losing acceptance means the learning is not used; a losing `supersede` leaves the learning as it was. Claims come only from intact versions, and retiring or damaging a replacement does not bring back what it replaced; that takes a new proposal.
- An incomplete window is never reported as empty. A window is complete only when complete, unfiltered collections cover it. Otherwise consolidation reports the missing spans instead of "nothing found".
- A collection describes exactly the snapshot it was imported from, with the digest of the snapshot's normalized contents. Importing the same snapshot again, from the same log or another log of it, keeps the stored collection and audits that one. Scope migration can retain multiple matching collection records for the same snapshot ID. A log with different contents under a snapshot ID already imported is refused before anything is stored; collect a new snapshot instead. An unseen snapshot older than one already imported from the same Hub repository is also refused, so it cannot restore old edits or deleted text. Replaying a known older snapshot keeps its collection but does not change current events. Normal imports enforce uniqueness in the same write that stores the comments, so when two imports with different contents race, only one is stored.
- Damaged records stop the operations that read them. If a grant, withdrawal, episode, event, or collection that an operation reads fails its schema, digest, or scope check, that operation refuses to run until `verify` finds the damage and someone repairs it. Learning decisions read only the records tied to their evidence, so damage elsewhere in the store does not block them. `verify` still checks every record. A damaged learning is never used, and reading it shows only its ID, state, kind, theme, and digests, each strictly checked. These checks catch altered records; they cannot catch a provider that omits or replays whole records.
- Comment text is data. It never changes settings or decisions, terminal output quotes it, and recall never includes raw comments. Input JSON that repeats a member name is refused.
- Recall writes each learning as plain lines of data, with the learning's text quoted as a JSON string. Every field, including who accepted the learning, has its line breaks turned into spaces and its control characters and invisible formatting characters removed: zero-width characters, tag characters, and marks that reorder text. The store refuses a person or agent ID that contains such characters, and the v1 schemas refuse a record with such an actor ID, so an ID reads the same everywhere it is shown. The character budget includes the full heading, framing, quotes, and newlines. A budget too small for the required framing is refused with the minimum it needs; recall never cuts off the framing or returns oversized text.
- Reading a learning is a use. `show` and `memories` read for review; when a learning's evidence no longer permits review, they withhold its content, evidence, and rationale. Add `--purpose instruction` to see exactly what an agent may read. `show --history` checks each version on its own, so an older version whose evidence or counterevidence no longer permits review shows only its state and digests.

## Contracts

The JSON Schemas in [`contracts/v1`](contracts/v1) are the normative contract. Every record names its schema version, and a stored v1 record is never read as another version.

| Schema | Record |
| --- | --- |
| `episode` | One review thread, session, or scenario run, with its source pin, actors, and the grants it was collected under |
| `event` | One append-only timeline entry, such as a comment, a label, a labeler's record that it found nothing to label, a status change, or a retraction |
| `evidence-ref` | The exact events and source pin behind a learning |
| `consent-grant`, `grant-withdrawal` | Permission for purposes, and its end |
| `memory-proposal` | What a consolidator returns |
| `memory-record` | One version of a learning and its lifecycle |
| `collection` | One import and whether it was complete |
| `provider-manifest` | What a provider is, what it supports, and where data goes |
| `export-manifest` | What left the store, for which purpose, and what was held back |
| `guidance`, `delivered-learning` | One recall by an agent, and each learning version it received with its exact text |
| `usage-report`, `used-learning` | An agent's report of which delivered learnings it used for a commit |
| `screenshot` | One screenshot in a usage report, named by the SHA-256 of its PNG bytes |
| `update-proposal`, `update-decision` | Suggested new wording for a learning, with the scores behind it, and a person's decision to apply or dismiss it |
| `audit-entry` | One operation, with IDs and digests but no content |

Each digest is `sha256:` plus the SHA-256 of the record's RFC 8785 canonical JSON. [`contracts/v1/vectors/canonical-json.json`](contracts/v1/vectors/canonical-json.json) holds shared vectors for other languages. Times are UTC with six fractional digits, so text order is time order. [`contracts/v1/examples`](contracts/v1/examples) holds a valid example of every record, and [`contracts/v1/invalid`](contracts/v1/invalid) holds records that must fail, each with its reason.

Programmatic inputs must use plain JSON objects and dense arrays with enumerable data properties; only an array's intrinsic `length` may be non-enumerable. Convert dates to timestamp strings and maps, sets, and class instances to JSON data before passing them to the store. Accessors and custom `toJSON` serializers, including those on arrays, are refused without running them, so the content hashed is the content storage keeps. Object properties whose value is `undefined` are omitted; an array item cannot be missing or `undefined`.

`src/contracts-validators.cjs` is generated from the schemas and needs nothing at runtime. After changing a schema, run `npm run schema:generate`; CI runs `npm run schema:check`.

### Reviewer identity

Hosts should include a stable authenticated user ID alongside the unchanged `login` in Hub comment snapshots. GitHub numeric identities use `githubId` and become `github-user:<scope.host>/<githubId>`. A Hub UUID uses `hubUserId` and becomes `hub-user:<Hub origin>/<hubUserId>`. Legacy local numeric identities may use `localId` only with scope host `local`. The importer keeps the login in `actor.login` only for display, so renaming an account does not create another reviewer and two actual accounts that used the same login stay distinct. A snapshot may name only one stable identity field; invalid supplied IDs are refused without falling back to a login. Repository and prototype source identifiers may likewise be legacy positive integers or UUIDs.

Old snapshots with neither ID remain readable as asserted login-based identities. Hosts opt into stable identities by adding top-level `reviewerIdentity: "stable-user-id"` to the collection log; numeric author or resolver IDs also imply that policy for callers that omit the declaration. Any other supplied declaration is refused. A valid import records that policy for the exact Hub origin and repository ID, even when the capture is filtered, incomplete, or empty, without changing its filters or completeness or collecting more comments. Hosts must still import valid empty captures rather than skip them, so old guidance cannot remain usable just because no author was returned. Active review consent remains required; a refused import changes nothing.

From adoption onward, unresolved login-only comments from that source may be read for review but cannot serve instruction, evaluation, analytics, training, or publication, and a later legacy snapshot cannot undo that restriction. Old-format stores that have not adopted stable IDs retain their legacy behavior, which does not establish that two logins belong to two people. Hosts must not treat that legacy count as verified identity. A replacement comment keeps the original feedback time, so migration never counts as new recent corroboration.

For each positively matched comment, adoption appends `identity_corrected` retractions of its legacy versions and an identity-bound replacement comment, even when the text and edit time did not change. It never aliases logins globally or rewrites sealed records, old approvals, or audit entries. Redacted payloads stay absent, and withdrawal rules still apply. Once a comment has a stable author, an import cannot rebind it to another user or downgrade it to a login-only identity. Repeated snapshots add no correction or replacement twice; collect a fresh snapshot ID when adding identity fields to a previously imported log.

Affected proposed learnings cannot be accepted against their old evidence, and affected approved learnings stop recall and export until legitimate rebuilding and human review. `status.identityNeedsReview` explains that state without changing the stored approval. Import results include `identityUpdates` with a reason, corrected event IDs, and affected proposed or accepted memory IDs; `status` also lists the action needed. New identity-bound comment versions need labeling again. If corrected evidence no longer meets the recurrence thresholds, no replacement proposal is produced and the old one remains unavailable. Guidance that already cites intact stable identities stays unchanged.

## Bring your own provider

A provider stores canonical records and returns them. It implements `manifest()`, `health()`, `appendRecords()`, `appendBatch()`, `readRecords()`, `appendMemoryVersion()`, and `readMemoryVersions()`. `appendBatch()` appends to several streams at once. Every append method also takes the audit entries that record the change, and stores the change and its entries in one atomic write. The contract is in [`src/provider-contract.mjs`](src/provider-contract.mjs) and the types are in [`index.d.mts`](index.d.mts). The learning store keeps every consent, purpose, scope, and approval rule, re-checks everything a provider returns, and stops on damaged records, so a provider never has to enforce consent itself. A provider must still be trusted to return every record it stored.

Importing agent sessions also requires `atomicObservationFence` and `atomicObservationCommit`: the provider checks consent changes and expiry in the same atomic write as the session and its audit entries. The reference providers support this. A custom provider without them can still serve other learning operations, but cannot import agent sessions until it implements the optional guard described in the contract.

Screenshot reports with consent also need `atomicObservationCommit` and a screenshot store with `putSync`. The provider checks the consent fence and runs the image write while holding the same write lock. Without both, the report is refused rather than saving images after consent is withdrawn.

Editing or reinstating a learning also needs an atomic decision fence and indexed evidence lookups in the provider contract. Without them, those decisions fail rather than risk approving withdrawn evidence. Every built-in provider supports both. A custom provider without them can still use other operations.

Run the conformance suite against your provider:

```js
import { memoryProviderConformance } from "@github/replica-learning/conformance"
import { createMemoryProvider } from "./my-provider.mjs"

memoryProviderConformance({ name: "my provider", createProvider: () => createMemoryProvider({ dataDirectory: makeEmptyDirectory() }) })
```

Then select it in the checkout's `.replica/learning/config.json`:

```json
{ "schemaVersion": "replica.learning-config/v1", "memory": { "provider": { "module": "./providers/my-provider.mjs" } } }
```

The module must be inside the checkout and export `createMemoryProvider(options)`. Every provider below passes the same suite:

| Provider | Choose it with | Stores | Redaction |
| --- | --- | --- | --- |
| SQLite, the default | `"sqlite"` | One database file, with the SQLite driver built into Node.js | Yes |
| PostgreSQL | `"postgres"` | The package-owned `replica_learning` schema, using the optional `pg` dependency | Yes |
| JSON Lines | `"jsonl"` | One file per stream that a person can read | Yes |
| In memory | `"in-memory"` | Process memory, for tests | Yes |
| Single file | [`test/fixtures/json-file-provider.mjs`](test/fixtures/json-file-provider.mjs) | One JSON file, written only from the contract with no imports from this package | No |

The optional `observation.redact` capability adds `redactRecord`, described in [`src/provider-contract.mjs`](src/provider-contract.mjs); without it, `redact` refuses with `unsupported`. The optional `records.delete` capability adds `deleteRecords`, which `delete`, `expire-guidance`, and `delete-repository` need. Every built-in provider has it. A provider must also store the `guidance`, `deliveries`, `usageReports`, `usedLearnings`, and `screenshots` streams.

Deleting a repository also needs atomic scope deletion. Expiring guidance and recording usage with a provider that deletes records need atomic usage-reference checks. Scoring and screenshot-bearing usage reports that require consent need the atomic observation fence and commit capabilities. Applying or dismissing an update needs atomic update decisions, and dismissing also needs an atomic score boundary. All built-in providers support these checks; custom providers without them refuse the affected operations. See [`src/provider-contract.mjs`](src/provider-contract.mjs) for the provider requirements.

The local screenshot store serializes screenshot reports and deletion for each repository, then removes that repository's leftover images when it is deleted. Consent-protected reports need a synchronous `putSync` method to write bytes under the provider's atomic consent fence; a custom store without it cannot record those reports. A custom screenshot store can provide `withScopeLock` and `removeScope` to offer the same cleanup; without them, deletion removes only images named by stored records.

Provider queries may filter audit entries with `operations`, together with scope, IDs, and time. An empty operations list matches nothing; omitting it returns every matching operation. Comment removal and imports that erase deleted text read only `evidence.redact` receipts, so their audit reads do not return the repository's growing recall history. SQLite indexes those operations, including when it opens an existing store. JSON Lines still scans the file, but reads it one line at a time and retains only matches; its writes retain only the existing IDs they need to check. Only `delete-repository` deletes audit entries; nothing compacts them.

## PostgreSQL storage

An operator can store learnings in an existing PostgreSQL database instead of a local SQLite file. Set `"memory": { "provider": "postgres" }` in the learning config and supply `REPLICA_LEARNING_DATABASE_URL` to each command. Standard PostgreSQL URLs support DNS names, IPv4, IPv6, and Unix sockets. Remote TCP connections require `sslmode=verify-full`; loopback connections and Unix sockets can use plaintext for local development. Never put a database URL or credential in `config.json`. Installing without optional dependencies keeps SQLite usable; PostgreSQL needs the optional `pg` package.

Before a runtime login uses the database, an operator runs `replica-learning migrate` with `REPLICA_LEARNING_MIGRATION_DATABASE_URL` set to a privileged connection URL. This command does not read the runtime URL or learning config. It creates the `replica_learning` schema, tables, indexes, and its migration ledger in a transaction. Retrying, including concurrent retries, is safe. Run it again before using a package version with new migrations. The runtime checks the ledger but never creates or migrates schema objects.

The migration login needs permission to create the schema and own its objects. Give a separate runtime login only `USAGE` on `replica_learning`, `SELECT` on its migration ledger, `SELECT`, `INSERT`, `UPDATE`, and `DELETE` on records, `SELECT`, `INSERT`, and `UPDATE` on decision generations, `SELECT`, `INSERT`, and `DELETE` on memory versions and decision memory targets, `SELECT` and `INSERT` on decision withdrawal targets, decision migration origins, scope mappings, and SQLite imports, `SELECT`, `INSERT`, and `DELETE` on decision grant sources, and `USAGE` on their identity sequences. After each migration, grant these privileges on newly created objects as needed. Restrict database access to trusted hosts: scope is a package-level boundary, not database row-level authorization.

To move an existing Hub SQLite store, stop Hub and every older client, set the runtime URL in a protected environment, and run `replica-learning import-sqlite --offline --dir <store> --repository github.com/repositories/<github-id> --legacy-repository github.com/repositories/<hub-uuid>`. The command verifies and reconciles the source scope, then copies its records, version history, and historical mappings in one PostgreSQL transaction. A retry of the same source is safe; a changed source or an occupied destination scope is refused. Other repository scopes in the database are unaffected. Verify the destination before switching Hub. Keep older clients offline: the retained SQLite copy is not synchronized and can still contain private or later-redacted text.

PostgreSQL stores the exact record JSON and indexes scope, IDs, time, episode, and audit operation. A write locks every affected scope until its transaction ends, and stores records and their audit entries together. Memory versions also check the expected prior digest. Redaction removes the payload from the current row, but old row versions may retain it until vacuum. Write-ahead logs and backups can retain it longer. Operators must set vacuum, WAL, backup, and replica retention policies to meet their deletion requirements; redaction does not erase those copies immediately.

For database checks, point `REPLICA_LEARNING_TEST_DATABASE_URL` at a dedicated disposable database and run `npm run test:database`. The test login needs `CREATEDB` and `CREATEROLE`; the tests create and remove their own databases and a restricted login. Never point this command at a database containing real learning data. Learning CI supplies its own PostgreSQL service.

## Label with Copilot

`replica-learning label` with no file labels every comment the labeler has not been asked about, then reports how many it labeled and what Copilot reported it cost. Add `--relabel` to ask about those comments again; new labels supersede earlier judgments by the same labeler. A reassessment that finds no label stops the earlier label from counting, even when a repository migration kept it on another copy of the comment. The built-in labeler uses the [Copilot SDK](https://github.com/github/copilot-sdk), an optional dependency that `npm ci` installs:

- Copilot sees only feedback the review purpose may use now, grouped in its thread, without who wrote it, plus the theme keys already in use so it reuses them. Agent replies are not sent as context. Before each request, the store rechecks the observations under the consent fence. Ordinary imports can continue during labeling. Imports that redact deleted comments, explicit redactions, and repository deletion wait for both imports and labeling to finish.
- Copilot is asked about each feedback message once. When it gives a message no label, or a label the contract refuses, the store records a `no_annotation` event for that labeler, so it is not asked about that message again. It can still see other eligible feedback as context in the same thread. An edited message is a new version and is asked about again.
- The session has no tools, refuses every permission request, and keeps its state in a new private directory that the command deletes, so a comment cannot make Copilot run anything.
- Copilot chooses the model (`auto`) unless `labeling.options.model` or `--model` names one. Each label records the model that wrote it.
- The store checks every label against the contract and refuses the rest. Labels are an agent's judgment: a consolidator turns recurring themes into proposals, and only a person accepts one.
- The credential is `COPILOT_GITHUB_TOKEN`, supplied explicitly by the host. Hub can mint a fresh read-only token from its configured GitHub App organization installation for each command, so organization policy, budget, and revocation remain authoritative without persisting the token. Hub also supports explicit local/backward-compatible ambient CLI and environment-token providers; it has no personal credential default and never falls back between modes. Without an explicit token, the package can use whoever is signed in to the Copilot CLI or the GitHub CLI on this machine. The config file never holds a credential.
- The runtime receives basic process settings, proxy bypass lists, and certificate settings, but not host authentication variables. For HTTP, HTTPS, and SOCKS proxies it receives only the scheme, host, and port, never the username, password, path, query, or fragment. Plain proxy addresses such as `proxy.example:8080` also work. The runtime cannot use a proxy that requires credentials from the proxy URL.
- Usage counts each model request, its tokens, and its AI credits in nano-AI units. The built-in labeler rounds positive fractional SDK counts up to whole tokens and nano-AI units per usage event, adding less than one unit per field, so known nonzero usage does not disappear. Custom labelers must return nonnegative safe integers; their reports are not rounded. GitHub's billing pages are authoritative.

Hosts that re-check authorization between requests can use `label --max-requests 1 --limit 400 --json`. The optional positive integer cap limits calls to the configured labeler, not the number of comments in a request or model-usage events. Omit it to retain normal multi-group labeling. Comments in groups beyond the cap remain unprocessed and are included in `remaining`; `considered` counts only comments actually sent. Call again after re-checking access to process the next group. Thread grouping and the 16,000-character group target are unchanged, so the cap does not promise a token or billing limit.

If a model request or persistence fails after labeling starts, the API throws an error with the partial `LabelingResult` in `details.labelingResult`. Reported usage from completed responses, and any usage the service reported before its failure, is retained; unavailable usage is never estimated. With `--json`, the command prints that partial report plus `error: { code, message }` on stdout and returns a nonzero exit status with the error on stderr. Hosts must record available usage before propagating the failure, not interpret the partial report as success. Completed markers stay durable and failed or skipped groups remain retryable. The store re-checks eligible comments and durable markers after a failure, including a write that committed before it reported an error. Relabeling keeps a conservative `remaining` count because an older judgment does not prove this run reassessed it. If the read also fails, the report includes `progressError` and keeps a conservative count rather than claiming exact progress. Invalid request caps are refused before opening the store or calling the labeler.

The command closes the labeler before emitting a result. If closing fails, it returns a nonzero status and retains any known result and usage in the error report with `cleanupError`. An earlier labeling or authorization error remains the primary error; cleanup never overwrites it. If no labeling result exists yet, errors still produce no JSON report.

A labeler failure remains the primary error even if the usage attached to it is malformed. The partial report includes `usageError` when that usage cannot be verified, and its totals retain only verified usage rather than estimating the missing cost. Hub can therefore record a token refusal and stop scheduled runs even when the request's cost is unknown, with the notice shown beside the failure.

To use another labeler, set `labeling.labeler` to `{ "module": "./path.mjs" }` exporting `createLabeler(options)`. A labeler returns labels for the comments it was asked about; the types are `MemoryLabeler` in [`index.d.mts`](index.d.mts). It must call `request.authorizeSend(start)` after connecting and immediately before each external request, so consent is checked at the actual send boundary.

## Score applied learnings

`replica-learning score <used-learning-id> --operation-id <uuid>` asks Copilot to judge one learning an agent said it used. For example, after an agent reports that "Keep form labels visible" shaped commit `a1b2c3`, the score says whether the agent followed it and how efficiently it led to good work:

1. Not efficient at all.
2. Slightly efficient.
3. Mostly efficient.
4. Highly efficient.

A score of 1 or 2 also names the main issue. A learning is scored only while the review evidence behind the version the agent received is allowed for evaluation; otherwise the command fails with `unavailable` and spends nothing. Copilot sees the learning text the agent received, the usage report, and the screenshots whose consent still allows evaluation. `--diff-file <file>` adds the Build's diff, cut at 200,000 characters. Sending a diff also requires an active, unbounded `evaluation` grant for `agent_session`; the store checks it again before Copilot receives the diff. Known secret patterns and common password and token assignments are removed from text before it is sent, but this cannot identify every secret or remove information from screenshots. Diffs and screenshots may still contain confidential information; include them only when their contents may be sent to Copilot. `--reviewer-verified-at <time>` tells Copilot that the reviewer who gave feedback on the prototype confirmed this work addressed it. A host scores the same use again with a new operation ID after verification, and both scores are kept. A hosted store keeps no screenshot bytes, so the host writes them to a directory as `<sha256 hex>.png` and names it with `--screenshots <dir>`.

`--review-threads <file>` adds Hub review threads about the work, so Copilot can weigh what people said. For example, a reviewer asks for visible labels on Build 11, a teammate replies "Looks right now" after Build 12, and two people react with 👍. The host writes a JSON file such as `{"scoredBuildNumber": 12, "until": "2026-12-08T09:00:00Z", "threads": [{"id": 456, "reactions": {"457": {"+1": 2}}}]}`, naming up to 100 threads on the report's prototype by their root comment ID, with reaction counts by comment ID. The store adds each thread's comments, at their newest version, and its resolution history, keeping only what consent allows for both evaluation and review. The optional `until` leaves out replies and resolution changes made from that time on, such as after the next Build started, so they aren't credited to this one; a thread's first comment always shows. It names people "person 1", "person 2", and so on, but shows comment text as written, so a name someone typed in a comment still appears. Known secrets are removed, and a comment that tries to direct the model is replaced with a note, as it is for labeling. Reaction counts attach only to comments the store shows. Threads are added in the host's order up to 100,000 characters; a thread that won't fit is skipped, and shorter ones after it are still added. The command fails with `not_found`, spending nothing, when none of the threads can be shown. The score records the comments it cited. It is hidden once one of them is deleted, redacted, or no longer consented. A host scores the same use again with a new operation ID after review feedback, and every score is kept. A later score of the same use replaces the earlier one when suggesting updates, so a re-score should include every input the earlier one had.

The store checks consent again before each model request and before saving a score. A score's reasoning also requires review consent. If consent ends during a request, the request cannot be recalled, but the result is not returned when review is no longer allowed. Every built-in provider guards these checks across processes. A custom provider needs the atomic observation fence and commit capabilities to score learnings.

Every score uses the strongest route Copilot offers, so scores stay comparable. It asks for Copilot Fusion at its max tier first. When Fusion is unavailable or does not take effect, it asks Copilot Auto which model it would choose and uses that model at its highest reasoning effort. Each score records the route it used. Inputs are treated as untrusted data, and the session has no tools, as in labeling.

The host names each attempt with `--operation-id`, so a retry keeps the first score. The output includes the usage in AI credits; with `--json`, a failed attempt still prints the usage it spent, so a host can keep to its budget. Deleting a learning deletes its scores.

## Suggest learning updates

`replica-learning propose-update <memory-id>` suggests new wording for an accepted learning when scored uses keep showing the same problem. For example, if agents followed "Keep form labels visible" in two Builds but still put labels beside the fields, it might suggest "Show a visible label above every form field" and say why.

Only scores of the current version count, and only scores whose evidence included the Build's diff, a reviewer's confirmation, or review threads. Each Build counts once, by its commit. Copilot is asked only when, in at least two Builds, the agent followed the learning and still scored 1 or 2 with an issue. It sees the newest 500 issues, groups them, names each group, and drafts the full new wording. A group becomes a suggestion only when it spans at least two Builds, more Builds than went well with a score of 3 or 4, and its wording differs from the current text. A run that finds too little evidence, or the same scores as a completed draft, spends nothing. Older suggestions without a score snapshot may be drafted again once. A run keeps all its suggestions or none, so a failed run drafts again in full. A no-change run records its score snapshot so it is not repeated until evidence changes.

A person decides with `apply-update` or `dismiss-update`. Applying records the wording, or the person's edit of it, as the learning's next version, the same way `edit` does. The host names each apply with `--operation-id`, so a retry finishes an apply that stopped partway. A host can also name a dismissal with `--operation-id`, so it can later tell its own dismissal from someone else's. A suggestion goes `stale` when the learning changes, when it is no longer accepted, when a score it relied on is gone or no longer shown, when the learning is superseded or in conflict, or when a newer suggestion names the same issue. A dismissed issue is suggested again only with at least two Builds first scored after the dismissal, one confirmed by a reviewer. Drafting needs the evaluation purpose, since it sends the learning to Copilot. Right before sending, it checks again that the review comments behind each issue are still there and consented, and stops if any changed. The route, usage reporting, secret scrubbing, and untrusted-input handling match [scoring](#score-applied-learnings).

Applying a suggestion stores its new learning version and decision together. Dismissals remember the last score stored when the decision is saved, so clock skew does not make old Builds count as new. Older dismissals without that snapshot use their decision time. Custom providers need atomic update decisions to apply or dismiss a suggestion, and an atomic score boundary to dismiss it.

## Bring your own consolidator

A consolidator has a `manifest` and `consolidate(request, view)`. It reads a frozen view of the evidence the purpose may use and returns proposals and diagnostics. The view shows a memory's content, evidence, and counterevidence only while its evidence permits the purpose. The store gives a consolidator no write access and saves everything it returns as proposed, up to the run's cap on new or changed proposals. A proposal it already holds unchanged does not count against the cap, so a consolidator should return every proposal it would make. A consolidator is code you choose to run; the frozen view is not a sandbox. Select one with `consolidation.consolidator` in the config, using `"recurrence"` (the default), `"none"`, or `{ "module": "./path.mjs" }` exporting `createConsolidator(options, builtins)`. `builtins` holds `createRecurrenceConsolidator` and `createNoopConsolidator`, so a module can build on them without importing this package.

The [Agent Memory Repo example](examples/agent-memory-repo/README.md) shows a custom consolidator and a publisher for an external memory repository.

The recurrence consolidator is deterministic. By default it proposes themes that come up in at least 2 threads or agent sessions. Problems, preferences such as taste or brand choices, questions, and praise all count. A repeated question shows what confuses people, and repeated praise shows what to keep doing. It counts every design feedback type, such as usability, design system, and scenario feedback, and performance feedback too. It skips feedback about agreement, the Replica workflow, or other topics. A local store working alone needs only 1, so you can see a suggestion from your first session. One prototype and one reviewer are enough. It holds back contested themes, themes with an accepted learning still in effect, and rejected themes without new support. When an accepted learning has stopped applying, for example because its evidence was withdrawn, a new proposal for the theme offers to replace it. Change the thresholds with `consolidation.options`.

## Decision model

A decision model is a small vision-language model that looks at screenshots of a page and answers typed questions with probabilities. `decision questions --by github:<login>` turns the accepted learnings into those questions: one yes-or-no question per learning, keyed by its ID, which learning the page breaks most clearly, and how far it is from all of them. Naming the person is required because the output contains customer-specific learning text; `--preview` avoids recording a use. By default it asks about the first 64 learnings recall ranks, the most a taskset asks about, and it reports training consent only when an active grant for training covers Hub review comments. A preview also reports `eligibleUntil`, the earliest upcoming time a learning or instruction grant may change which learnings apply, so a caller holding the questions can stop before sending them after that time. [ADR 0002](../../docs/adr/0002-decision-model-and-rl-environment.md) explains the design, and [Train a decision model](../../docs/decision-model.md) runs the reference environment and trainer.

`decision taskset` reads two files and writes tasks for the [brand-check environment](environments/brand-check/README.md):

- A training export from `export --purpose training`. It includes the collection metadata needed to establish whether a thread's exported history is complete. The command refuses any other purpose and a learnings-only export. It also refuses an export whose records fail their checks, that holds a record its manifest does not list or lacks one it does, or that files an event under another episode, because any of these can change a label.
- A Builds file that identifies its Hub origin and Hub repository ID, then names each Build's screenshots by page, width, and theme. `createdAt` orders a prototype's Builds with their numbers, and `publishedAt` records when the Build became available for review. Paths are relative to the Builds file. This host-neutral layer defines and consumes the file; a later TypeScript Hub layer will produce it:

```json
{
  "schemaVersion": "replica.decision-builds/v1",
  "source": {
    "hubOrigin": "https://replica.example.com",
    "repositoryId": 42
  },
  "builds": [
    {
      "prototypeId": 12,
      "number": 3,
      "createdAt": "2026-10-06T08:00:00Z",
      "publishedAt": "2026-10-06T09:00:00Z",
      "screenshots": [
        { "route": "/checkout", "size": "desktop", "theme": "light", "path": "12-3-default-desktop-light.png" },
        { "route": "/checkout", "size": "narrow", "theme": "dark", "path": "12-3-default-narrow-dark.png" }
      ]
    }
  ]
}
```

A thread that supports an accepted learning labels its Build as breaking the learning on the page the thread points to. When the reviewer who wrote the cited comment, or the comment a cited label is about, resolved the thread after writing it, the latest Build that came after the thread's Build and was published by then follows the learning, unless a current thread on that Build and page reports the same theme. A follows label also requires a complete, unfiltered collection from the same Hub source and no evidence omitted from the export; otherwise the taskset conservatively keeps only breaks labels. Someone who only labeled the comment did not raise the problem, so their resolution does not count. Neither does a resolution that shares its time with another status change, because nothing in the export says which came last. Builds come in the order of `createdAt`, then number, because Hub numbers Builds as it finds them. A screenshot belongs to a thread's page only when its route matches the page exactly, including the query and fragment. Tasks are split into training, development, and test sets by prototype.

A task shows every screenshot of its page, desktop before narrow and light before dark, because review comments do not record the width or theme the reviewer saw. A page gets a "breaks" label only when the Builds file has all four of its screenshots, since the problem may show only in a missing one. Even then, a problem the reviewer found after scrolling, opening a menu, or resizing the window to another width may not show in any screenshot. A "follows" label rests on the reviewer's check of the fix, which may have covered only one width and theme.

Hub names each screenshot by the address the build action was asked to capture. The build action follows redirects and Controls URL defaults without recording where the page ended up, so a comment made at the address a page redirects to finds no screenshot.

The output directory must be new and, inside a checkout, under `.replica/`. It holds:

| File | Contents |
| --- | --- |
| `taskset.json` | The export and export digest it came from, permitting grant IDs and purposes, review and evidence digests, task counts for each split and label, retention metadata, and how much evidence it skipped and why |
| `tasks.jsonl` | One task per line: its split, images, the questions, labels for the yes-or-no questions the evidence answers, and where the labels came from |
| `images/` | A copy of each screenshot, and of the image `--brand-sheet` names, which every task then shows first as a reference |

The command skips evidence it cannot turn into a label, and reports each reason:

| Reason | Meaning |
| --- | --- |
| `evidence-not-exported` | The export holds the learning but not the thread or comment it cites |
| `evidence-not-hub-review` | The thread did not come from Hub review comments |
| `evidence-not-comment` | The learning cites nothing in the thread that is a comment or a label on one |
| `thread-start-unavailable` | The export does not hold the comment that started the thread, for example because someone deleted it |
| `route-unknown` | The comment does not say which page it points to |
| `status-ambiguous` | Two status changes on the thread share the latest time, so nothing says which came last |
| `resolved-before-evidence` | The thread was resolved before someone wrote the cited comment, for example by editing it after the resolution |
| `build-unknown` | The Builds file does not list the Build the thread started on, so no later Build can be found |
| `resolved-without-later-build` | The thread was resolved before the prototype had a later Build |
| `follows-contradicted` | A thread on the later Build reports the same theme |
| `conflicting-labels` | One page got both labels for one learning |
| `screenshot-missing` | The Builds file has no screenshot of that page |
| `renderings-incomplete` | The page lacks a screenshot at one width or theme, so it gets no "breaks" label |
| `learning-over-limit` | More than 64 learnings were accepted, and recall ranks this one below the first 64 |

The [single-node reference Replica decision runtime](environments/brand-check/README.md#run-the-single-node-reference-runtime) is customer-operated. Its authenticated API registers private content-addressed tasksets, tracks cancellable jobs with hard credit and time limits, stores immutable candidates with authoritative connector usage, requires generation-checked promotion or rollback, and serves the promoted result through an authenticated scoring endpoint. It also discloses content-free runtime copy metadata and accepts idempotent consent-withdrawal deletion requests. A deletion revokes readiness, inference, promotion, uploads, and new training first; cancels matching jobs; removes or retention-tombstones tasksets, candidates, and reports through their connectors; and remains pending until every copy is gone or has a documented legal reason. Durable job limits, usage, promotion history, privacy receipts, and idempotency records survive restart. The fixture proves the lifecycle without a GPU or model download, but its candidates are development/test-only and cannot be promoted in production. Provider-neutral [infrastructure connectors](environments/brand-check/README.md#replace-the-infrastructure) separate tasksets, artifacts, durable jobs and leases, candidates and promotions, privacy inventory and deletion receipts, training, inference, credentials, and content-free usage reporting so local and hosted implementations can share one conformance suite.

## Local storage

Local Hub can inspect a checkout with `inspect-solo-store --dir <checkout>/.replica/learning`. This reads the saved identity without opening the provider or contacting GitHub. Hub uses the returned scope and store key when making a decision; see [Hub's local learning storage](../../hub/docs/learning-foundation.md#private-storage).

The default provider keeps every record in one SQLite file, `learning.sqlite`, in the learning data directory. In a checkout that directory is `.replica/learning/`, which the starter already ignores and no dev server or build serves. Inside a checkout, the command stores data and writes exports only under `.replica/`, after following links, and only when Git ignores that exact path and tracks no files in it. Anywhere else in the checkout it refuses, including the checkout root and directories whose names merely start with two dots. Directories are created with mode 0700 and files with 0600, and the providers refuse a directory other users can read. They also refuse a store file or directory that is a symbolic link, has a second name, or resolves outside the data directory, including the files SQLite keeps beside its database, and they open files without following links. Otherwise anyone who can write the data directory, such as a coding agent in the checkout, could plant a link that sends the store's reads and writes to another file. The SQLite driver built into Node.js cannot open a file without following links, so the SQLite provider checks the database file before it opens it and again right after, and refuses it unless it is the same file. It checks the files SQLite keeps beside the database right after opening, too. These checks guard against links placed ahead of time. A process running as the same user can still swap a file between them.

The SQLite provider runs every write in a `BEGIN IMMEDIATE` transaction, which locks out other writers, including other processes, until it ends; write-ahead logging lets readers continue. A change and its audit entry share one transaction. A new learning version is written only when the latest one has the digest the store expects. Each row keeps the record's exact JSON, so digests still verify. A redaction replaces the comment's row with a copy that has no text. The database overwrites removed text with zeros, and a redaction ends with a checkpoint that empties the write-ahead log; if another process is reading at that moment, the next checkpoint does. Backups and copies of the file keep their own text.

The JSON Lines provider writes one file per stream under `v1/`, in a form a person can read. After any crash or error, the store holds each write whole or not at all. A call that succeeds has stored its write. A call that fails has stored nothing, except when the disk reports an error while the write commits. Then the call fails with `storage_outcome_unknown`, and the write may or may not be stored, though never in part. On file systems where Node.js can sync directories, which are those of Linux and macOS, all of this also holds after a power failure, and a stored write survives one, as long as the disk keeps what it reports as synced.

The provider keeps that guarantee this way:

- Every write goes through a journal, `v1/.pending`, whether it adds one record or an import's episodes, events, collection, and audit entries. The writer records the length of each file it will change, and syncs the journal and `v1/`. It writes and syncs each file, then adds a line to the journal that marks the write committed, and syncs it. That sync is the commit point. After it, the call succeeds, whatever happens while closing or deleting the journal.
- Every name the write relies on is synced before the commit point. Before a provider's first commit, it syncs every directory on the store's path, from `v1/` up to the top of its file system, because another process may have created part of the path without syncing it yet. After that, a write that creates a stream file syncs `v1/`. The provider also syncs the parent of each directory it creates.
- A write that fails before the commit point is undone before the error is reported: the writer cuts each file back to its recorded length, syncs it, and deletes the journal. If the disk fails during the undo too, the journal stays, and the next read or write finishes the undo. Once the writer has begun the commit line, it cuts files back only after dropping that line and syncing the journal both succeed. If either fails, it leaves every file whole and the journal in place, and the call fails with `storage_outcome_unknown`. The next read or write then keeps the whole write or cuts all of it back, and so does recovery after a power failure.
- Reads see only committed writes. Reads and writes take one lock file that only its holder removes, and on one machine a lock is broken only after its process has exited. If taking or releasing the lock fails before the file is removed, the same process removes it at the start of its next read or write of that store, through any provider, even if the lock's token was only partly written. Before each read and write, the holder finishes a write that stopped: it keeps a committed one and undoes any other. A read therefore needs write access to the store. A line without its newline is never read as a record. A store whose directory does not exist yet reads as empty, and reading it creates nothing.
- Taking ownership, removing a lock, and reclaiming an abandoned one take turns through `v1/.lock-break`. A paused writer whose unfinished lock was reclaimed is refused before it enters the journal, and cannot remove its successor's lock. The marker itself is never reclaimed by age, because its holder could still be paused. If its process crashes, calls time out with `conflict`; remove the marker only after checking that all processes using the store have stopped. Invalid lock entries, such as symbolic links, are refused rather than followed.
- A redaction is atomic and durable. It rewrites the events file through a copy with a random name, renames the copy into place, and syncs `v1/`. If that sync fails, the call fails with `storage_outcome_unknown`, because the redaction shows at once but may not survive a power failure. A failed rewrite deletes its copy, the next read or write deletes one a crash left, and until then `verify` reports it, because it may hold removed text.

It is weaker than SQLite in these ways:

- Reads and writes take turns, because they share one lock. With write-ahead logging, SQLite lets reads continue during a write.
- A redaction leaves the old events file's bytes on the disk until the file system reuses their space. SQLite overwrites removed text with zeros.
- Writes are slower. Each one syncs the disk at least five times, and a provider's first write also syncs every directory above the store.
- On Windows, Node.js cannot sync a directory, so a power failure can lose a newly created file's directory entry.

Anyone who can open the files sees every stored comment, whatever the grants say: the learning store, not the provider, decides who may use a record and for what. `verify` reports any record whose schema, digest, or history fails.

## Not in this version

- The commit SHA in comment results. Evidence pins the prototype and Build number, which Hub keeps unique per prototype. Naming the commit needs one more field in the canvas comment API.
- Experience scenarios, a capture proxy, and production model training and serving. [ADR 0001](../../docs/adr/0001-learning-extension-architecture.md) describes how they attach to these contracts, and [ADR 0002](../../docs/adr/0002-decision-model-and-rl-environment.md) adds the first environment and development-only fixture runtime.
