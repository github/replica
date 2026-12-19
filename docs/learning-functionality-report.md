# How Replica learns for future prototypes

This report describes the learning implementation in Replica: how feedback becomes a suggestion, how people decide which suggestions become guidance, and how an agent receives that guidance. It covers the local and hosted paths, not a separate team design system or general repository instructions.

## Page 1: The learning loop

**Replica learns by storing and retrieving approved guidance, not by changing model weights.** Feedback from prototype work becomes evidence. A labeler identifies themes, a consolidator proposes reusable guidance, and a person decides whether to accept it. Only eligible, accepted guidance can reach a later prototype task.

```mermaid
flowchart LR
    A[Prototype feedback] --> B[Consent and evidence]
    B --> C[Label themes]
    C --> D[Propose recurring guidance]
    D --> E[Person reviews]
    E -->|Accept or edit| F[Approved learning]
    F --> G[Recall for a later task]
    G --> H[Prototype and report use]
    H --> A
    E -->|Reject or defer| I[Not active]
```

Two paths supply evidence:

| Path | Evidence and initiation | Decisions |
| --- | --- | --- |
| **Local** | With consent, the agent submits user and agent messages, outcomes, and optional Pick & polish notes through the learning MCP connection. Background analysis labels feedback and proposes learnings. | A person reviews suggestions in supported client forms or uses local commands. |
| **Hosted Hub** | A configured Hub imports repository review-comment snapshots. Connected agents can also submit Pick & polish notes when separately enabled; Hub does not store their surrounding chats. | Repository administrators review suggestions on the Learnings page. |

Local setup prepares a private connection in the prototype checkout. The starter asks the agent to call `get_guidance` before each prototype task and `submit_session` after each local request, subject to the person's consent. Hub learning requires durable storage and a verified Copilot connection; daily runs are off unless an operator enables them. Failure to connect does not stop ordinary prototyping and must not be reported as saved learning.

For example, feedback asking for visible form labels can become a suggested rule. Until a person accepts it, it is not delivered as guidance. Even afterward it is guidance, not an instruction that overrides the user's request or repository rules.

Sources: [Learning overview and local connection](../packages/learning/README.md#connect-an-agent), [starter instructions](../starters/shared/REPLICA-AGENTS.md#learning-from-prototype-work), and [Hub learning foundation](../hub/docs/learning-foundation.md).

<div style="break-after: page; page-break-after: always;"></div>

## Page 2: Selecting suggestions

**Selection has two stages:** a labeler interprets eligible feedback; a consolidator chooses which labeled themes deserve a proposal. Neither step approves the resulting instruction.

1. **Collect evidence.** A Hub review thread becomes an episode pinned to the repository, prototype, and Build. A local agent session is another kind of episode. Messages, comments, labels, edits, and retractions become events. Session import skips tool calls and output and removes known secret patterns; this is not a guarantee that every sensitive value is removed.
2. **Label feedback.** The default Copilot labeler sees consent-eligible feedback grouped by thread, without author identities. It assigns a theme, reusable statement, signal, observation kind, and stance. It can also record that no label applies. It treats feedback as untrusted data and has no tools. A person or a different configured labeler can provide labels instead.
3. **Consolidate.** The default deterministic recurrence consolidator groups current labels by theme. It counts distinct threads or sessions, reviewers, prototypes, and Builds, and keeps supporting and opposing evidence with the proposal. It uses the most common statement for the suggested wording.

```mermaid
flowchart TD
    A[Eligible feedback] --> B[Theme labels and stances]
    B --> C{Enough distinct evidence?}
    C -->|No| X[Hold back]
    C -->|Yes| D{Disagreement at least equals support?}
    D -->|Yes| X
    D -->|No| E{Already active or rejected without new support?}
    E -->|Yes| X
    E -->|No| F[Proposed learning with evidence]
```

The default threshold is **two distinct threads or agent sessions**, with one reviewer and, where prototype evidence exists, one prototype. A local store working alone uses one episode. Problems, preferences, questions, and praise can count; enabled signals include usability, accessibility, visual quality, content, interaction, design systems, scenarios, and performance. The recurrence options can change thresholds and included signals.

The consolidator holds back themes when as many distinct reviewers contradict as support them. It also skips an effective accepted learning for the same theme and does not repeat a rejected theme without more supporting episodes. If a previously accepted learning no longer applies, a new proposal can offer to replace it. A run normally stores at most ten new or changed proposals; later runs can reach the remainder. A custom consolidator can replace the default, but its output remains proposed until a person decides.

Sources: [Consolidator guide](../packages/learning/README.md#bring-your-own-consolidator), [labeler guide](../packages/learning/README.md#label-with-copilot), and [recurrence implementation](../packages/learning/src/consolidators/recurrence.mjs).

<div style="break-after: page; page-break-after: always;"></div>

## Page 3: Approval, storage, and safeguards

**A person controls the transition from proposal to active guidance.** They can accept, edit, reject, or defer a proposal and inspect its support and contradictions. Later, a person can edit, retire, reinstate, or replace a learning. A decision is bound to the reviewed record or review digest, so an outdated review cannot silently approve changed content. The local CLI records asserted human identities; Hub authenticates its users and restricts decisions to repository administrators.

```mermaid
stateDiagram-v2
    [*] --> Proposed
    Proposed --> Accepted: Person accepts or edits
    Proposed --> Rejected: Person rejects
    Accepted --> Accepted: Person edits
    Accepted --> Retired: Person retires
    Rejected --> Accepted: Person reinstates
    Retired --> Accepted: Person reinstates
    Accepted --> Superseded: Accepted replacement takes effect
```

**Storage separates policy from persistence.** The learning store checks scope, consent, evidence, approval, and lifecycle rules; a provider persists records and audit entries. Evidence and learning versions are generally append-only, with an explicit redaction mechanism for removing event payloads. Versioned contracts and digests help detect altered records, while atomic writes associate changes with their audit entries. The provider is still trusted not to omit or replay whole records.

| Store | Where it is used |
| --- | --- |
| SQLite | Package default and a Hub private-store option. |
| JSON Lines | New local `setup` stores use readable files under `.replica/learning/`; existing SQLite stores stay on SQLite. The directory must be ignored by Git. |
| PostgreSQL | A separately configured shared database using the package-owned schema. |
| In-memory or custom | In-memory is for isolated operations such as tests. Teams can supply a conforming provider. |

Every record belongs to a repository scope. GitHub-backed scopes use the repository's numeric ID; a checkout without a GitHub origin can use a generated local ID. Hub keeps its stores private and checks access before invoking the package.

**Consent is purpose-specific.** Review, instruction, evaluation, analytics, training, and publication are separate purposes. A grant must cover the evidence source and its time. Withdrawal can immediately stop a learning from being recalled, including when its supporting **or opposing** evidence is no longer eligible. Redaction removes event text and prevents it from serving as evidence, but outside exports, backups, and the learning's own stored wording may need separate follow-up. Training and publication require their own grants; neither follows automatically from approval.

Sources: [Architecture and safeguards](adr/0001-learning-extension-architecture.md), [local storage and rules](../packages/learning/README.md#rules), and [Hub private storage](../hub/docs/learning-foundation.md#private-storage).

<div style="break-after: page; page-break-after: always;"></div>

## Page 4: Guiding and improving later prototypes

**Recall selects eligible accepted learnings for each task.** The agent calls `get_guidance` over MCP; the underlying recall checks the repository scope, learning state, evidence permissions, and lifecycle. Superseded, conflicted, damaged, expired, or otherwise ineligible records are not delivered. The task text influences ordering, not a requirement that every returned learning match a keyword.

The default ranker compares words in the task with the learning's content, theme, and applicability references. It orders by shared-word count, then by distinct prototype support, distinct reviewer support, most recent approval, and ID. This is deterministic lexical ranking, not semantic search. By default recall returns up to **20 learnings within a 6,000-character budget**; a learning that does not fit is skipped. It renders each learning on one line and frames it as untrusted guidance, not permission to run commands or open links.

```mermaid
flowchart LR
    A[Accepted records] --> B[Check scope, state and consent]
    B --> C[Rank against task and support]
    C --> D[Apply count and text budgets]
    D --> E[Guidance and delivery IDs]
    E --> F[Agent builds prototype]
    F --> G[Optional usage report for commit]
    G --> H[Optional scoring and update suggestion]
    H --> I[Person decides]
```

Each recorded recall keeps the guidance and exact delivered learning text with delivery IDs. After an authorized commit, the agent can report which delivered learnings it actually used, tied to the commit SHA. This is the agent's claim, not proof of compliance. Before-and-after screenshots require the appropriate consent. Recording use does not authorize a commit or publication.

The optional evaluation loop can score a reported use from 1 to 4, subject to evaluation consent. When sufficiently evidenced uses of the current version repeatedly score poorly despite the agent following it, Replica can suggest revised wording. A person must apply, edit, or dismiss the suggestion; scoring never silently rewrites guidance.

The system therefore has two human gates: consent controls whether evidence may be used for a purpose, and approval controls whether proposed wording becomes active. Its quality still depends on the feedback, labeling, review, and actual agent behavior; stored guidance does not guarantee a better prototype.

Sources: [Recall implementation](../packages/learning/src/recall.mjs), [agent tools and usage reports](../packages/learning/README.md#connect-an-agent), [scoring](../packages/learning/README.md#score-applied-learnings), and [suggested updates](../packages/learning/README.md#suggest-learning-updates).
