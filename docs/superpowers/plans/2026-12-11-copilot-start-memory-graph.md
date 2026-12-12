# Copilot Start Page, Team Memory and Agent Patterns Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replica 2.0: Copilot works inside Replica's existing chrome. Connecting offers a streamlined cloud agent or today's local agent. With the cloud agent, the template page turns into the Copilot session in place: a message-parts thread on the left, the existing preview on the right, and Build, Changes and Create PR on a branch. Each repository's Customize page (guardrails, skills, hooks, environment) applies to every brief and build. The brief check, team memories (with AgentDB's owner/expiry/purpose/describe rules) and the Graphiti-style knowledge graph feed Copilot, with six A&H patterns shown by one moment map.

**Architecture:** Memory stays in `packages/learning`; Hub reaches it only through the `replica-learning` CLI (`runLearningCommand`), as today. The graph is a derived index in two Hub tables built from approved memories by a Copilot `extract` job. The A&H `patterns-core` primitives are vendored and rendered with Primer.

**Tech Stack:** Node 24, `packages/learning` (`.mjs`, `node --test`), Hub (Express, Prisma/PostgreSQL, BullMQ, React Router, Primer, Vitest projects `node`, `node-database`, `browser`, Storybook).

**Spec:** `docs/superpowers/specs/2026-12-11-copilot-start-memory-graph-design.md` sections 2–4, plus `docs/superpowers/specs/2026-12-11-replica-2-copilot-integrated-design.md`, which replaces its section 1 and wins where they differ. Both extend `docs/superpowers/specs/2026-12-11-copilot-advisor-design.md`. `2026-12-11-copilot-session-page-amendment.md` is superseded; do not build from it.

**Prerequisite:** every task of `docs/superpowers/plans/2026-12-11-copilot-advisor.md` is done. This plan consumes its `LENSES`, `createCopilotAdvisor`, `advise` CLI, `advisor_advice` table and functions, `processAdvisorRequest`, `readAdvisorEnabled`, `LENS_IDS`/`LensId`, the 20-asks-per-hour cap (`reserveAuthenticationRateLimit`, operation `advisor-ask`) and `PrototypeCanvasAdvisor`.

## Global Constraints

- Everything new is behind `REPLICA_ADVISOR_ENABLED` (`readAdvisorEnabled`). Flag off: upstream behaviour, including `/repositories/:id/new`.
- The Replica harness stays intact: no existing route, component, API, migration or test is removed or changed in meaning. Additions only; existing suites must pass unchanged in every task.
- Copilot output and memory text are untrusted: rendered as text, never HTML; passed through the learning package's untrusted-input handling (`oneLine`, `INVISIBLE`) before any prompt.
- Copilot is the only model. No Python, no graph server, no new PostgreSQL extension. No OpenRouter or other fallback backend (decided 2026-12-11).
- Every Copilot system prompt (brief check, advice, extract) opens with this context line, exactly: `Replica is the prototyping tool you are working inside: a team describes a product idea and you build an interactive prototype of it in their repository, with its templates and design system. Replica is never the product being prototyped; never ask which app to replicate.` (Tasks 3 and 4 assert the prompt starts with it.)
- Every Copilot call (brief check, advice, extract) counts against the cap: 20 asks per repository per hour.
- Memory expiry: default 90 days, maximum 365. Expired, retired, consent-withdrawn or redacted memories are never surfaced and their graph rows are deleted.
- Only approved, in-effect memories reach Copilot as "Team context" or the graph. Scope: repository- and product-scoped memories only.
- Memory actions (Keep, Correct, Forget, Undo, Remember this) need write access to the repository; reading cards needs read access. Every action is audited with the actor's GitHub login (`github:<login>`).
- Vendored A&H code carries: `Copyright (c) 2026 Agents & Humans contributors` under the MIT licence, in `hub/client/utils/agent-patterns-core/LICENSE`. No A&H CSS ships; use Primer and `--hub-*` tokens.
- There is no separate Copilot page and no parallel shell. Everything renders inside `routes/workspace` and `routes/workspace-content`, with the existing repository navigation, settings layout and account menu. New routes are a child of `templates/:templateId` and `repositories/:repositoryId/customize`.
- The existing Copilot app hand-off (`useCopilotHandoff`, `authorizeCopilotHandoff`, `createPrototypeSubmission`, `productContinuation`) keeps working. It remains the path for the local agent and for anyone who picks `Open in Copilot app instead`. Its only change is that the dialog title reads `Open in Copilot app` when the flag is on; with the flag off, the copy is unchanged.
- The cloud path never asks for an install, a token, a local folder, a port or a terminal command (Task 9 asserts this).
- Customize never stores secrets. Secret-like environment names are refused (Task 10).
- Session copy (exact):
  - composer placeholder: the template page's existing `branchPlaceholder`
  - steps: `Apply team setup`, `Hook: <name>`, `Read team memories`, `Check the brief`, `Create branch`
  - buttons: `Build it`, `Create PR`, `View PR`
  - tabs: `Preview`, `Changes`, `Memories` (Memories appears only when the repository has at least one in-effect memory; Task 16)
  - memories line: `Used <n> team memories · read with <lenses>`
  - memory prefix: `Copilot remembers:`
  - navigation: `Customize`
  - Prototypes filter: `Drafts`
  - Agent-choice copy is in Task 9.
- Task 8's `Delegation` stays in the pattern library. The session thread doesn't use it, because the plan is typed text.
- Conventional commits, `feat(hub): …` / `feat(learning): …`. Follow `hub/docs/storybook.md` for every visual change.

## Review Focus

- The brief changes while a check is running → the late result is ignored (matched by brief digest), never shown against the new text. *(Task 7, Task 12)*
- A memory is forgotten or expires while a page that shows it is open → Keep/Forget on it returns 409 and the card is removed, not an error page. *(Task 7)*
- Copilot cites a memory id that was not in the context it was given → the citation is dropped and the point still shows. *(Task 3)*
- The cap is reached while someone is typing a brief → the "Server refuses" pattern shows the reason; typing and the composer keep working. *(Task 12)*
- An extract reply contains kinds or relations outside the ontology, or edges to entities it didn't return → those items are dropped and the rest is stored. *(Task 4, Task 5)*
- The person sends a brief with the cloud agent → the preview iframe is the same element before and after session mode, so it doesn't reload and the bridge isn't lost. *(Task 12, Task 14)*
- A Customize environment item named like a secret is refused server-side even if the client skips validation. *(Task 10)*
- The cloud check refuses (no seat, policy, access) → the previous agent choice is kept and a next step is always offered. *(Task 9)*
- The flag is off, or the agent is local → submitting a brief produces exactly today's hand-off. *(Task 12)*

---

### Task 1: Memory descriptions with owner, purpose and expiry

**Files:**
- Create: `packages/learning/src/describe.mjs`, `packages/learning/test/describe.test.mjs`
- Modify: `packages/learning/src/cli.mjs` (`memories` output adds `description` per memory)

**Interfaces:**
- Produces: `describeMemory(memory, { now = new Date() } = {}) → { id, title, text, owner: string | null, purpose: string | null, reason: string | null, expiresAt: string | null, expiresInDays: number | null, sources: { kind, ref }[], line: string }`. `owner` is the actor of the accepting decision (`github:` prefix stripped); `purpose` is the first grant purpose on the memory's evidence; `line` is exactly `Owner <owner> · expires in <n> days · from <source>` or `Owner <owner> · No expiry · from <source>`.
- Produces: `memories --json` items gain `description` (the object above).

- [ ] **Step 1: Write failing tests** `describeMemory returns owner from the accept decision`, `… says "No expiry" when expiresAt is missing`, `… counts whole days to expiry` (expiresAt = now + 60d → `expires in 60 days`), `… returns null owner for a proposal never accepted`, and a CLI test that `memories --json` includes `description.line`.
- [ ] **Step 2:** `cd packages/learning && node --test test/describe.test.mjs` → FAIL (module missing).
- [ ] **Step 3: Implement** reading only existing record fields (`accepted`, evidence, grants); no new stored fields.
- [ ] **Step 4:** `npm test` in `packages/learning` → PASS including the conformance suite.
- [ ] **Step 5: Commit** `feat(learning): describe memories with owner, purpose and expiry`.

### Task 2: Renew and remember commands

**Files:**
- Modify: `packages/learning/src/store.mjs` (new `renewMemory`), `packages/learning/src/cli.mjs` (commands `renew`, `remember`)
- Test: `packages/learning/test/renew-remember.test.mjs`

**Interfaces:**
- Produces: `store.renewMemory(context, id, { expectedDigest, days = 90, by, operationId }) → memory` — appends a new version whose only content change is `expiresAt = now + days`, accepted by `by`, in one atomic write with its audit entry. `days` must be 1–365, else `invalid_input`. Retired or expired memories → `conflict`.
- Produces: CLI `renew <memory-id> --digest <sha256:…> --by <id> [--days <n>]` → JSON memory.
- Produces: CLI `remember --title <t> --content <c> --source <url> --by <id> [--days <n>] --purpose <p> --reason <text>` → JSON proposal (state `proposed`), `expiresAt` required (default 90 days, max 365). It never accepts.

- [ ] **Step 1: Write failing tests:** `renew keeps the memory accepted and moves expiresAt` (state still `accepted`, `recall` still returns it), `renew refuses 0 and 366 days`, `renew of a retired memory is a conflict`, `remember creates a proposal with expiresAt 90 days out`, `remember never creates an accepted memory`.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement** `renewMemory` using the same version-append path as `editMemory` plus the accept write `acceptMemory` uses; `remember` calls `proposeMemory` with kind `decision`.
- [ ] **Step 4:** `npm test` → PASS (conformance suite unchanged).
- [ ] **Step 5: Commit** `feat(learning): renew and remember memories`.

### Task 3: Brief check and team context in `advise`

**Files:**
- Modify: `packages/learning/src/advisors/copilot.mjs`, `packages/learning/src/advisors/lenses.mjs`, `packages/learning/src/cli.mjs`
- Test: `packages/learning/test/advise-brief-context.test.mjs`

**Interfaces:**
- Consumes: advisor plan Task 1 `createCopilotAdvisor`.
- Produces: `advise({ lens, prototype, context })` where `context = { memories: { id, line, text }[], facts: { memoryId, fact }[] }` (optional); reply `{ points: { text: string, memoryIds: string[] }[] }`. Memory ids not in `context.memories` are removed.
- Produces: `checkBrief({ brief, context }) → { willBuild: string[], wontTouch: string[], productPoints: { text, memoryIds }[], scopeClear: boolean }`, each list ≤ 5 items, each item ≤ 200 characters.
- Produces: CLI `advise --mode brief --input <file> [--context <file>]` and `advise --input … --lens … [--context <file>]`.

- [ ] **Step 1: Write failing tests** with a fake `connect`: `drops cited memory ids that were not provided`, `caps willBuild at 5`, `scopeClear false when the reply says so`, `context text passes through oneLine before the prompt` (a zero-width space in memory text is absent from the prompt sent).
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement**; the prompt labels context as `Team context (decisions people approved; cite by id)`.
- [ ] **Step 4:** run → PASS.
- [ ] **Step 5: Commit** `feat(learning): brief check and team context for advise`.

### Task 4: Ontology and `extract` mode

**Files:**
- Create: `packages/learning/src/advisors/ontology.mjs`
- Modify: `packages/learning/src/advisors/copilot.mjs`, `packages/learning/src/cli.mjs`
- Test: `packages/learning/test/extract.test.mjs`

**Interfaces:**
- Produces: `ENTITY_KINDS = ["Prototype","Screen","Person","Audience","Decision","Constraint","Lens"]`, `RELATIONS = ["prov:wasAttributedTo","prov:wasDerivedFrom","prov:wasInvalidatedBy","dcterms:replaces","dcterms:subject","appliesTo","contradicts","constrains"]`, `JSON_LD_CONTEXT = { prov: "http://www.w3.org/ns/prov#", skos: "http://www.w3.org/2004/02/skos/core#", schema: "https://schema.org/", dcterms: "http://purl.org/dc/terms/" }`.
- Produces: `extract({ memories: { id, text }[] }) → { entities: { key, kind, name, summary }[], edges: { from, to, relation, fact, memoryId }[] }`; entities ≤ 30, edges ≤ 60.
- Produces: CLI `advise --mode extract --input <file>`.

- [ ] **Step 1: Write failing tests:** `drops entities with unknown kinds`, `drops edges with unknown relations`, `drops edges whose from/to key is not a returned entity`, `drops edges whose memoryId was not given`.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement with zod. **Step 4:** run → PASS.
- [ ] **Step 5: Commit** `feat(learning): extract a knowledge graph from memories`.

### Task 5: Knowledge graph tables

**Files:**
- Create: `hub/schema/knowledge-entity.prisma`, `hub/schema/knowledge-edge.prisma`, migration `hub/schema/migrations/<timestamp>_knowledge_graph/migration.sql`
- Create: `hub/server/repositories/knowledge-graph/{store-extraction,delete-memory-graph,walk-team-facts}/index.ts` with `index.db.test.ts` each

**Interfaces:**
- Produces: `storeExtraction(prisma, { repositoryId, extraction, memoryExpiresAt: Map<string, Date | null> }) → { entities: number, edges: number }`. Entities upsert on (repositoryId, kind, lower(name)). An edge that `contradicts` an existing valid edge sets that edge's `invalidAt = now`.
- Produces: `deleteMemoryGraph(prisma, { repositoryId, memoryIds: string[] })` — deletes their edges, then entities left with no edges.
- Produces: `walkTeamFacts(prisma, { repositoryId, seedNames: string[], hops = 2, limit = 12, now = new Date() }) → { memoryId, fact }[]` — recursive CTE over edges with `invalidAt IS NULL` and (`expiresAt IS NULL OR expiresAt > now`), nearest first.

- [ ] **Step 1: Write failing DB tests:** `a contradicting edge invalidates the older edge instead of deleting it`, `deleteMemoryGraph removes orphaned entities only`, `walk stops at two hops`, `walk skips expired and invalidated edges`, `walk never crosses repositories`.
- [ ] **Step 2:** `npx vitest run --project node-database server/repositories/knowledge-graph` → FAIL.
- [ ] **Step 3: Implement**; run `npm run db:validate` and generate the migration with `npm run db:migrate -- --name knowledge_graph`.
- [ ] **Step 4:** tests PASS; `npm run db:drift` clean.
- [ ] **Step 5: Commit** `feat(hub): knowledge graph tables`.

### Task 6: Team context, extraction job and graph sync

**Files:**
- Create: `hub/server/domains/team-memory/{read-team-context,sync-memory-graph}/index.ts` (+ tests), `hub/server/domains/advisor/extract-memories-job/index.ts` (+ test)
- Modify: advisor plan's `processAdvisorRequest` to pass `--context`

**Interfaces:**
- Consumes: Task 1 `memories --json` (`description`), Task 3 `--context`, Task 4 `--mode extract`, Task 5 functions, `runLearningCommand`, `learningStoreArguments`.
- Produces: `readTeamContext({ repositoryId, text, run }) → { memories: { id, line, text }[] (≤3 for cards, ≤8 for prompts via option), facts: { memoryId, fact }[] }` — `recall` ranking first, then graph distance, then recency; only accepted, unexpired memories.
- Produces: `extractMemoriesJob = { name: "advisor.extract-memories", schema: z.object({ repositoryId: z.string(), memoryIds: z.array(z.string()).min(1).max(20) }).strict() }`, enqueued after an accept decision and after `renew`.
- Produces: `syncMemoryGraph({ repositoryId, run, prisma })` — lists in-effect memory ids and calls `deleteMemoryGraph` for every graph memory id not in the list; runs before `readTeamContext` builds facts and after retire/withdraw/redact decisions.

- [ ] **Step 1: Write failing tests:** `team context omits a memory retired since extraction` (and its facts), `team context caps cards at 3`, `extraction job counts against the cap` (21st ask in an hour is refused), `advice job sends --context with the memories found`.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** run → PASS.
- [ ] **Step 5: Commit** `feat(hub): team context and memory graph jobs`.

### Task 7: Brief-check and team-memory routes

**Files:**
- Create: `hub/server/routes/api/repositories/advisor-brief/index.ts`, `hub/server/routes/api/repositories/team-memory/index.ts` (+ `index.db.test.ts` each)
- Modify: `hub/server/routes/index.ts` (mount when `readAdvisorEnabled()`), `hub/client/application/hub/contracts` (response schemas)

**Interfaces:**
- Produces: `POST /api/repositories/:id/advisor/brief-checks { brief }` (Hub session, write access) → `202 { id, digest, status: "pending" }`; identical brief digest within a day → the existing row, no new ask. `GET /api/repositories/:id/advisor/brief-checks/:checkId` → `{ id, digest, status: "pending" | "ready" | "failed", result?: { willBuild, wontTouch, productPoints, scopeClear }, error? }`. Refusals: 403 no write access, 409 Copilot not connected, 429 cap reached, each with `{ code, message, nextStep }`.
- Produces: `GET /api/repositories/:id/team-memory?text=` (read access) → `{ cards: { id, title, text, line, expiresAt }[] }` (≤3). `POST …/team-memory/:memoryId/keep|forget|undo` and `POST …/team-memory/remember { title, content, source, reason }` (write access) → updated card or 409 `{ code: "memory_changed" }` when the memory is no longer in effect. `GET …/team-memory/:memoryId.jsonld` → JSON-LD using `JSON_LD_CONTEXT`.
- Brief checks are rows in `advisor_advice` with `buildId = null`, `lens = "product"` and a new nullable `briefDigest` column (add to that table's migration in this task).

- [ ] **Step 1: Write failing route tests:** `read-only member cannot ask or keep` (403), `same brief twice spends one ask`, `keep on a retired memory returns 409 memory_changed`, `jsonld of another repository's memory is 404`, `cap reached returns 429 with nextStep`, `flag off → routes are not mounted` (404).
- [ ] **Step 2:** run → FAIL. **Step 3:** implement; Keep → `renew`, Forget → `retire`, Undo → `reinstate`, Remember → `remember`, all with `--by github:<login>` then `syncMemoryGraph`. **Step 4:** PASS.
- [ ] **Step 5: Commit** `feat(hub): brief check and team memory routes`.

### Task 8: Agent patterns and the moment map

**Files:**
- Create: `hub/client/utils/agent-patterns-core/` (copy of `~/fow-cobuild/shared/patterns-core/src` files used: `contract.ts`, `index.ts` subset), `LICENSE`
- Create: `hub/client/components/agent-pattern-{delegation,memory-card,ambient-status,server-refusal,permission-refusal,human-handoff}/{index.tsx,stories.tsx,styles.css,types.ts,index.test.tsx}`
- Create: `hub/client/utils/select-copilot-moment/index.ts` (+ test)

**Interfaces:**
- Produces: `selectCopilotMoment({ surface: "start" | "advisor", refusal?: Refusal, status?: "checking" | "finished" | "stuck", briefCheck?: BriefCheckResult, connected: boolean, dismissed: string[] }) → { pattern: "server-refusal" | "permission-refusal" | "ambient-status" | "delegation" | "human-handoff" | null, … }`. Priority: refusal (`permission-refusal` when not connected) > status > delegation/handoff. Dismissed patterns are skipped.
- Produces components: `Delegation({ willBuild, wontTouch, scopeClear, onConfirm, confirming })` (renders `That's right, build it`; disabled with the reason when `!scopeClear`), `MemoryCard({ card, onKeep, onCorrect, onForget, onUndo, copyHref, busy })` (prefix `Copilot remembers:`; `Keep` reads `Set expiry` when `card.expiresAt` is null; `Copy link` copies `copyHref`, a Hub URL that needs repository read access), `AmbientStatus({ state, text })`, `ServerRefusal({ message, nextStep })`, `PermissionRefusal({ href })`, `HumanHandoff({ state: "ready" | "accepted" })`.

- [ ] **Step 1: Write failing tests:** `refusal outranks status and delegation`, `not connected shows permission-refusal`, `dismissed delegation yields null`, `Delegation disables confirm when scope is unclear and says why`, `MemoryCard renders its line and never HTML` (text `<b>x</b>` renders literally).
- [ ] **Step 2:** `npx vitest run --project browser client/components/agent-pattern-* client/utils/select-copilot-moment` → FAIL.
- [ ] **Step 3: Implement**; stories mirror A&H names (Delegation: Drafting, Confirmed, No Scope; Memory: New Memory, Correct, Delete, Undo Delete; Ambient Status: Quiet, Job Finished, Stuck; Agent Workflow: Server refuses the approval; Permissions: Refused Request; Human Handoff: Ready To Review, Accepted).
- [ ] **Step 4:** tests PASS; `npm run storybook:build` succeeds.
- [ ] **Step 5: Commit** `feat(hub): agent patterns and moment map`.

### Task 9: Agent choice in Connect — cloud and local

**Files:**
- Create: migration `hub/prisma/migrations/<timestamp>_copilot_agent_choices/migration.sql`, model `CopilotAgentChoice` in `hub/prisma/schema.prisma`
- Create: `hub/server/domains/copilot-agent/{index.ts,index.db.test.ts}` (choice storage and the cloud check), `hub/server/routes/api/copilot-agent/{index.ts,index.test.ts}`
- Create: `hub/client/features/copilot-agent-choice/{index.tsx,en.ts,types.ts,styles.css,stories.tsx,index.test.tsx}`
- Modify (additive only): `hub/client/pages/copilot-connection-page/index.tsx` (render `CopilotAgentChoice` under the existing wizard or connected summary when the flag is on), `hub/server/routes/index.ts` (mount when `readAdvisorEnabled()`), `docs/getting-started.md` (keep the "Connect Copilot" section in step with the copy below)

**Interfaces:**
- Consumes: `readAdvisorEnabled`, Hub session auth and the person's GitHub sign-in (`create-github-authentication-context`), `getCopilotConnectionStatus`, the GitHub App installation client, the existing hand-off (`authorizeCopilotHandoff`, `createPrototypeSubmission`), whose behaviour does not change.
- Produces table: `copilot_agent_choices(user_id pk fk, agent "cloud"|"local", repository_id null, checked_at null, refusal text null, updated_at)`.
- Produces routes:
  - `GET /api/copilot-agent` → `{ agent: "cloud"|"local"|null, repositoryId, hubConnected, refusal: null | { code, message, nextStep } }`
  - `PUT /api/copilot-agent { agent, repositoryId? }`:
    - `agent: "local"` stores the choice and returns 200.
    - `agent: "cloud"` runs `checkCloudAgent({ user, repositoryId })` and returns 200 on success.
    - On refusal it returns 409 with `{ code: "no-seat"|"policy-blocked"|"no-repository-access"|"hub-not-connected"|"unreachable", message, nextStep }`, and the previous choice is kept.
  - `GET /api/copilot-agent/repositories` → repositories where the Hub's GitHub App is installed and the person has write access, current one first.
- Produces `checkCloudAgent({ user, repositoryId, github }) → Promise<{ ok: true } | { ok: false, code }>`. It checks the person's Copilot seat and the organization's cloud agent policy for the repository with the person's token, and repository write access with the installation client. Every GitHub call goes behind the existing provider abstraction and is faked in tests.
- Produces `CopilotAgentChoice({ choice, repositories, onChoose, onCheckAgain })`:
  - Heading `How should Copilot build your prototypes?`.
  - Cloud card: `Cloud agent` with a `Recommended` label, body `Copilot works on a branch in GitHub and Replica shows the preview here. Nothing to install.`, button `Use the cloud agent`.
  - Local card: `Local agent`, body `Copilot works on your computer in the GitHub Copilot app, with the Replica canvas. For people who want to run the prototype themselves.`, button `Set up the local agent`.
  - Cloud flow screens: `Signed in as @<login>`, then `Check Copilot`, then `Choose repository`, then `Copilot cloud agent is ready. Write a brief on any template to start.`
  - Local flow: the six-item checklist from spec §5 (the plugin commands in a copyable code block), ending `Briefs you send will open in the Copilot app.`
  - Refusal copy and next steps exactly as in the spec §5 table. Every refusal keeps `Use the local agent` (or `Choose another repository`) visible.
- `CopilotAgentChoiceDialog` is the same component in a Primer `Dialog`. Task 12 opens it on a first send with no choice.

- [ ] **Step 1: Write failing tests:**
  - `flag off → /api/copilot-agent 404 and no choice section renders`
  - `local choice never calls GitHub`
  - `cloud with no seat → 409 no-seat and the previous choice is kept`
  - `policy-blocked names the repository`
  - `no write access → 409 no-repository-access`
  - `hub not connected → members see the administrator line, administrators see the wizard`
  - `cloud flow never renders an input for a token, path, port or command`, which asserts that no `input[type=password]` and no text input other than the repository picker exists
  - `every refusal renders a next step button`
- [ ] **Step 2:** run (`npx vitest run --project node-database server/domains/copilot-agent`, `--project node server/routes/api/copilot-agent`, `--project browser client/features/copilot-agent-choice client/pages/copilot-connection-page`) → FAIL.
- [ ] **Step 3:** implement. Run the migration only against `TEST_DATABASE_URL`.
- [ ] **Step 4:** PASS, and the existing copilot-connection suites still pass unchanged. Stories: choice, cloud checking, cloud ready, each refusal, local checklist, member with Hub not connected, narrow.
- [ ] **Step 5: Commit** `feat(hub): choose a cloud or local Copilot agent`.

### Task 10: Customize — storage, routes and page

**Files:**
- Create: migration `<timestamp>_copilot_customizations`, model `CopilotCustomization`
- Create: `hub/server/domains/copilot-customize/{index.ts,validate.ts,defaults.ts,compose-prefix.ts,index.db.test.ts,validate.test.ts,compose-prefix.test.ts}`, `hub/server/routes/api/repositories/customize/{index.ts,index.db.test.ts}`
- Create: `hub/client/application/hub/routes/repository-customize/{index.tsx,index.test.tsx}`, `hub/client/pages/customize-page/{index.tsx,en.ts,types.ts,styles.css,stories.tsx,index.test.tsx}`
- Modify (additive only): `routes/product-routes.ts` (add `route("customize", "routes/repository-customize/index.tsx")`), `hub/client/features/workspace-nav/types.ts` (optional `customizeLabel?: string`), `hub/client/features/repository-navigation/index.tsx` (render a `Customize` item after Learnings only when `customizeLabel` is set, which the loader does only when the flag is on)

**Interfaces:**
- Produces table: `copilot_customizations(id uuid pk, repository_id, kind "guardrail"|"skill"|"hook"|"environment", name text, text text, hook_when "before-brief"|"after-build"|"before-pr" null, enabled bool, position int, updated_by text, updated_at)`. A repository with no rows reads the defaults from spec §6, and the first save writes them.
- Produces `validateCustomization(items) → { ok: true, items } | { ok: false, code: "too-many"|"too-long"|"bad-name"|"duplicate"|"looks-like-secret", index }` with these rules:
  - at most 40 items
  - name ≤ 60 and text ≤ 600
  - environment names match `^[A-Z][A-Z0-9_]{1,40}$`
  - a name matching `/KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|PRIVATE/i` is refused with `looks-like-secret`
  - duplicate names within a kind are refused
- Produces `composeCustomizationPrefix(items) → string`, which covers only the enabled items, is at most 1,500 characters and is passed through `oneLine`/`INVISIBLE`. Plus `hooksFor(items, when) → { name, text }[]`.
- Produces routes:
  - `GET /api/repositories/:id/customize` → `{ items, canEdit }`, with repository read access.
  - `PUT /api/repositories/:id/customize { items }` → 200 `{ items }`. It needs repository admin permission or Hub administrator, and returns 403 otherwise and 400 `{ code, index }` from validation. Each save writes a security audit with `github:<login>`.
- Produces `CustomizePage({ repository, items, canEdit, onSave })`:
  - Four tabs (`Guardrails`, `Skills`, `Hooks`, `Environment`), each a list with an enable switch.
  - An add form; hooks have a `When` select.
  - Read-only for people who can't edit, with the line `Repository administrators edit these.`
  - The secret refusal reads `This looks like a secret. Secrets stay in Hub settings, never in Customize, because Customize is shown to everyone on the repository.`

- [ ] **Step 1: Write failing tests:**
  - `defaults when no rows`
  - `API_KEY is refused as looks-like-secret and nothing is saved`
  - `duplicate name refused`
  - `41 items refused`
  - `member reads but cannot save (403)`
  - `prefix includes only enabled items and is ≤ 1500 chars`
  - `prefix strips invisible characters`
  - `flag off → route 404 and no Customize nav item`
  - `nav item renders after Learnings when the label is set`
- [ ] **Step 2:** run → FAIL. **Step 3:** implement (migration against `TEST_DATABASE_URL` only). **Step 4:** PASS. Existing repository-navigation stories and tests pass unchanged. New stories: administrator, member read-only, secret refused, narrow.
- [ ] **Step 5: Commit** `feat(hub): customize Copilot guardrails, skills, hooks and environment per repository`.

### Task 11: Message-parts thread

**Files:**
- Create: `hub/client/features/copilot-thread/{index.tsx,parts.tsx,en.ts,types.ts,styles.css,stories.tsx,index.test.tsx}`, `hub/client/utils/copilot-markdown/{index.tsx,index.test.tsx}`

**Interfaces:**
- This is the chatcn "message-parts" pattern, built natively in React, Primer and `--hub-*` tokens. Its interaction model is copied, not its code: chatcn depends on shadcn, Tailwind and `@base-ui/react`, which Hub doesn't use, and a second component system would split the design system.
- Produces types:
  ```ts
  type CopilotPart =
    | { type: "text"; role: "user" | "copilot"; text: string; streaming?: boolean }
    | { type: "tool"; id: string; title: string; detail?: string; state: "running" | "done" | "failed"; startedAt: number; durationMs?: number; output?: string }
    | { type: "plan"; plan: BriefPlan; lenses: LensId[]; memoryCards: MemoryCardData[] }
    | { type: "thinking" }
  ```
  `BriefPlan` is Task 7's brief-check result: willBuild, wontTouch, productPoints, scopeClear and missing.
- Produces `CopilotThread({ parts })`:
  - Consecutive tool parts are wrapped in one collapsible `Steps` group.
  - `ToolRow` shows a status glyph, title, mono detail and a status label (`Running`, then live seconds, then the formatted duration: `< 1000` → `<n> ms`, otherwise `<n.n> s`) and a chevron that expands `output`.
  - `Thinking` renders only after 300 ms with no other part, and once rendered stays ≥ 400 ms.
  - The caret follows a streaming text part and gains the `idle` class after 600 ms without a delta.
  - Plan parts render typed text, with the collapsed line `Used <n> team memories · read with <lenses>` that opens to `MemoryCard`s. There is no `Delegation` card.
- Produces `copilotMarkdown(text)`, which renders paragraphs, lists, headings, bold, inline code and fenced code as React elements, never `dangerouslySetInnerHTML`.

- [ ] **Step 1: Write failing tests:**
  - `tool row shows Running then settles to 454 ms`
  - `8500 ms formats as 8.5 s`
  - `consecutive tools group under Steps`
  - `thinking does not render before 300 ms and stays 400 ms`
  - `caret goes idle after 600 ms`
  - `plan renders the memories line collapsed and no Delegation`
  - `markdown renders <script> as text`
  - `failed tool row is announced to screen readers`
- [ ] **Step 2:** run (`--project browser client/features/copilot-thread client/utils/copilot-markdown`) → FAIL. **Step 3:** implement with fake timers in tests. **Step 4:** PASS. Stories: brief steps, streaming text, plan clear, plan unclear, failed step, long output, light and dark.
- [ ] **Step 5: Commit** `feat(hub): Copilot thread with message parts`.

### Task 12: The template page becomes the session

**Files:**
- Create: migration `<timestamp>_copilot_sessions`, models `CopilotSession`, `CopilotSessionMessage`
- Create: `hub/server/domains/copilot-sessions/{index.ts,index.db.test.ts}`, `hub/server/routes/api/repositories/copilot-sessions/{index.ts,messages.ts,index.db.test.ts,messages.db.test.ts}`, `packages/learning/src/copilot/chat.mjs` (+ `chat.test.mjs`), CLI command `chat` in `packages/learning/src/cli.mjs`
- Create: `hub/client/features/copilot-session-panel/{index.tsx,types.ts,styles.css,stories.tsx,index.test.tsx}`
- Modify (additive only):
  - `routes/product-routes.ts`: add `route("templates/:templateId/sessions/:sessionId", "routes/product-browse/index.tsx")`, the same module.
  - `routes/product-browse/index.tsx`: the loader reads the session when `params.sessionId` is set, and `authorizeHandoff` is passed only when the agent is local or unset.
  - `hub/client/pages/replica-browse-page/{index.tsx,types.ts,stories.tsx,index.test.tsx}`: an optional `session` prop and an optional `agent` prop.
  - `hub/client/components/prototype-brief-composer` (optional `overflowActions` prop).
  - `hub/client/application/hub/view-models/product-continuation/index.ts`: `productContinuation({ advisorEnabled })` returns the dialog title `Open in Copilot app` when the flag is on, and today's copy otherwise; every other string is unchanged.
  - the Prototypes index: a `Drafts` filter listing the person's sessions.

**Interfaces:**
- Consumes: Task 7 brief check, Task 9 `GET /api/copilot-agent` and `CopilotAgentChoiceDialog`, Task 10 `composeCustomizationPrefix` and `hooksFor`, Task 11 `CopilotThread`, `canStartPrototypeSession(product, viewer, repositoryId)`, the 20-asks cap (`reserveAuthenticationRateLimit`, operation `advisor-ask`), `runLearningCommand`.
- Produces tables: `copilot_sessions(id uuid pk, repository_id, template_id, owner_id, agent "cloud", title text, build_branch text null, pull_request_url text null, prototype_id null, created_at, updated_at)` and `copilot_session_messages(id uuid pk, session_id fk cascade, role "user"|"copilot", kind "text"|"plan"|"step", text text, plan jsonb null, step jsonb null, lenses text[], created_at)`.
- Produces routes:
  - `GET /api/repositories/:id/copilot/sessions` → the owner's sessions, newest first, ≤ 50.
  - `GET …/copilot/sessions/:sid` → the session with its messages as `CopilotPart[]`. Another person's session returns 404.
  - `POST …/copilot/sessions { templateId }` → 201 `{ id }`, and needs `canStartPrototypeSession`.
  - `DELETE …/copilot/sessions/:sid` → 204.
  - `POST …/copilot/sessions/:sid/messages { message ≤ 4000, lenses }` streams `text/event-stream` with `event: part` (a `CopilotPart`, upserted by `id` for tool parts), then `done` or `error`. The first message emits these steps in order:
    1. `Apply team setup`
    2. one `Hook: <name>` per before-brief hook
    3. `Read team memories`
    4. `Check the brief`
    5. the plan part
  - A later message re-runs the brief check over all the person's messages joined (last 4000 chars) and emits an updated plan when the reply clarifies scope, or else streams a text reply through `replica-learning chat` (NDJSON `{"type":"delta","text"}` … `{"type":"done"}`, ≤ 20 history turns).
  - Refusals 403, 409 and 429 return `{ code, message, nextStep }`.
- Produces `CopilotSessionPanel({ session, parts, composer })`, a 360 px panel holding the thread with the composer slot at its foot. Under 900 px it becomes a sheet with a `Preview` toggle.
- `ReplicaBrowsePage` behaviour:
  - With a cloud agent, submitting creates the session, navigates to the child route with `replace: false`, and moves the existing composer element into the panel's slot. The preview subtree stays mounted: same `iframeRef`, no reload, `previewReady` unchanged.
  - With no agent, it opens `CopilotAgentChoiceDialog`.
  - With a local agent, it runs today's hand-off unchanged.
  - The composer's overflow offers `Open in Copilot app instead`, which runs the existing hand-off with the current brief.

- [ ] **Step 1: Write failing tests:**
  - `flag off → session child route renders not-found and submit runs the existing hand-off`
  - `local agent → submit runs the existing hand-off unchanged`
  - `no agent → submit opens the agent choice`
  - `cloud agent → submit enters session mode without remounting the preview iframe`
  - `back returns to template mode`
  - `first message streams Apply team setup, each before-brief hook, Read team memories, Check the brief, then the plan`
  - `a later clarifying reply updates the plan`
  - `brief changed while checking → the late result is ignored (digest)`
  - `cap reached → 429 with nextStep and the composer stays usable`
  - `a person never sees another person's sessions`
  - `read-only member cannot create a session (403)`
  - `Drafts filter lists only my sessions`
- [ ] **Step 2:** run → FAIL. **Step 3:** implement (migration against `TEST_DATABASE_URL` only). **Step 4:** PASS. The full existing `replica-browse-page`, `product-browse` and `product-new` suites pass unchanged. Stories: template mode, session first message, plan clear, plan unclear, refused, local agent, narrow sheet.
- [ ] **Step 5: Commit** `feat(hub): turn the template page into a Copilot session in place`.

### Task 13: Cloud build to preview, Changes and Create PR

**Files:**
- Create: `packages/learning/src/copilot/build.mjs` (+ test), CLI command `build`
- Create: `hub/server/routes/api/repositories/copilot-sessions/build.ts` (+ `build.db.test.ts`)
- Create: `hub/client/features/copilot-changes/{index.tsx,stories.tsx,styles.css,types.ts,index.test.tsx}`
- Modify (additive only): `hub/client/pages/replica-browse-page` (title-bar `Changes` tab, branch chip, `Build it` / `Create PR` / `View PR`)

**Interfaces:**
- Consumes: SDK 1.0.34 `createSession({ cloud: { repository: { owner, name, branch } } })` with the person's token, Task 9's cloud check, Task 10 `composeCustomizationPrefix` and `hooksFor(items, "after-build" | "before-pr")`, the GitHub App installation client, `canStartPrototypeSession`, and Replica's existing build pipeline and preview, both unchanged.
- **Step 0 is a spike** (no commit). Run the SDK against a scratch repository, never a real one, and confirm two things:
  1. Which token Copilot cloud agent accepts: the Hub GitHub sign-in token or a separate consent.
  2. Which session events name the branch and any pull request.
  Record both in the task report. If the sign-in token is insufficient, Task 9's cloud flow adds one GitHub consent screen in place of `Signed in as @<login>`. If the events don't name the branch, the build route names it `copilot/<session-id-8>` and passes it as `repository.branch`.
- Produces CLI: `replica-learning build` reads `{ owner, name, branch, prompt }` and writes NDJSON `{"type":"step","id","title","state","durationMs?"}` / `{"type":"branch","name"}` / `{"type":"pull_request","url"}` / `{"type":"done"}` / `{"type":"error","code"}`.
- Produces routes:
  - `POST …/copilot/sessions/:sid/build`:
    - requires the latest plan's `scopeClear`, `canStartPrototypeSession` and a cloud agent choice
    - streams `event: part` as SSE: `Create branch`, then the agent's steps, then each `Hook: <name>` for after-build
    - stores step messages and sets `build_branch`
    - the prompt is the Customize prefix, the brief, the accepted plan and the cited memory titles
    - if the cloud session is unavailable → 409 `{ code: "handoff", prompt }`, and the client offers `Open in Copilot app` with that prompt
  - `GET …/copilot/sessions/:sid/changes` → `{ files: { path, additions, deletions, patch | null }[], additions, deletions }`, comparing the default branch with `build_branch`.
  - `POST …/copilot/sessions/:sid/pull-request` runs the before-pr hooks as steps, then opens a draft PR as the person and stores and returns `{ url }`. A second call returns the same URL.
- The preview updates through the existing pipeline. When Hub records a build for `build_branch`, the session's preview switches to it, and `prototype_id` is stored when the prototype record exists. No new preview mechanism.
- Produces `CopilotChanges({ files, onClose })`: `Changes` with `+a −d`, a per-file header, and a unified diff table on `--hub-*` success and danger subtle backgrounds. A null patch shows `Too large to show here`. The title-bar order is the branch chip, `Preview | Changes`, then `Build it` → `Create PR` → `View PR`.

- [ ] **Step 1: Write failing tests:**
  - `build refuses when the scope is unclear`
  - `build without create permission is 403`
  - `local agent cannot call build (409)`
  - `cloud unavailable returns handoff with the prompt`
  - `after-build hooks appear as steps`
  - `the prompt starts with the Customize prefix`
  - `changes parse +/− counts and null patches`
  - `create PR twice returns the same url`
  - `Build it → Create PR → View PR`
  - `preview switches to the session branch's build when it is recorded`
  - `flag off → build routes 404`
- [ ] **Step 2:** run → FAIL. **Step 3:** implement, with GitHub and the SDK behind the existing provider abstraction and faked in tests; no live GitHub in tests. **Step 4:** PASS. Stories: building, built preview, changes open, large file, PR open.
- [ ] **Step 5: Commit** `feat(hub): build Copilot sessions in the cloud with preview, Changes and Create PR`.

### Task 14: Session motion with anime.js

**Files:**
- Modify: `hub/package.json` (add `animejs@^4.5.0`, client only)
- Create: `hub/client/application/hub/motion/{index.ts,index.test.ts}`
- Modify: the Task 11–13 components to call the motion helpers

**Interfaces:**
- Produces `useMotionScope(rootRef)`, which wraps `createScope({ root })` in `useEffect` and calls `revert()` on unmount.
- Produces helpers `flipToSession`, `enter`, `planReveal`, `memoriesCascade`, `streamCaret`, `paneSlide`, `countUp`, `press`. Each is a no-op when `matchMedia("(prefers-reduced-motion: reduce)")` matches.
- Timing (from `~/copilot-poc/public/motion.js`):
  - `flipToSession`: FLIP of the composer and preview, 320 ms `outExpo`, panel from 28 px
  - `enter`: 280 ms `outCubic`, rising 10 px
  - plan lines stagger 35 ms; memories stagger 50 ms
  - caret 520 ms alternate
  - pane 320 ms `outExpo` from 28 px; file heads stagger 80 ms; the first 40 rows stagger 12 ms
  - count-up 600 ms
  - press scales to 0.94 with `createSpring({ stiffness: 260, damping: 22 })`
  - tool-row expand stays a CSS `grid-template-rows` transition
- Only `transform` and `opacity` animate.

- [ ] **Step 1: Write failing tests:**
  - `reduced motion: helpers do not call animate and content is visible`
  - `scope reverts on unmount`
  - `flipToSession leaves the preview iframe in place`
  - `countUp ends on the exact value`
  - `pane animates only the first 40 rows`
- [ ] **Step 2:** run → FAIL. **Step 3:** implement and wire. **Step 4:** PASS. Every Task 11–13 story also renders with reduced motion, and `npm run storybook:build` succeeds.
- [ ] **Step 5: Commit** `feat(hub): session motion with anime.js`.

### Task 15: Advisor panel uses memory and patterns

**Files:**
- Modify: advisor plan's `hub/client/features/prototype-canvas-advisor/index.tsx` (+ stories, tests); canvas advisor route reply adds `memoryIds` per point and `cards` for cited memories
- Modify: `hub/client/features/learnings-library` cards show `describeMemory().line` (owner · expiry · source) via the existing learnings overview response

**Interfaces:**
- Consumes: Task 3 point shape `{ text, memoryIds }`, Task 8 `MemoryCard`, `ServerRefusal`, `AmbientStatus`, `HumanHandoff`, `selectCopilotMoment({ surface: "advisor", … })`.
- Produces: each point with citations shows `Based on: <memory title>` opening its `MemoryCard`; 403/409/429 from asking render `ServerRefusal`; running shows `AmbientStatus`; "Make it a note" shows `HumanHandoff` ready → accepted.

- [ ] **Step 1: Write failing tests:** `point with a citation shows Based on`, `429 renders the server refusal with its next step`, `make it a note moves handoff to accepted`.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** PASS, stories updated.
- [ ] **Step 5: Commit** `feat(hub): advisor panel shows memory and agent patterns`.

### Task 16: Memories canvas tab with list and graph views

Approved 2026-12-11. The POC's memory graph (`~/copilot-poc/public/graph.js`, live at /copilot/) becomes a third session canvas tab beside `Preview` and `Changes`, so a team can see how its memories connect while Copilot works.

**Files:**
- Create: `hub/server/routes/api/repositories/team-memory/graph.ts` (+ `graph.db.test.ts`)
- Create: `hub/client/features/copilot-memories/{index.tsx,stories.tsx,styles.css,types.ts,layout.ts,layout.test.ts,index.test.tsx}`
- Modify (additive only): the Task 13 title-bar tabs in `hub/client/pages/replica-browse-page`

**Interfaces:**
- Consumes: Task 5 tables (`knowledge_entity`, `knowledge_edge`), Task 6 `syncMemoryGraph`, Task 1 `describeMemory`, Task 7 keep/forget/undo routes and `MemoryCard`, Task 14 `useMotionScope`.
- Produces: `GET /api/repositories/:id/team-memory/graph` (read access) → `{ memories: { id, title, line, expiresAt }[], entities: { key, kind, name }[], edges: { from, to, relation, memoryId }[] }`. Calls `syncMemoryGraph` first; only in-effect memories and edges with `invalidAt IS NULL` and unexpired; never crosses repositories; ≤ 200 entities, ≤ 400 edges, nearest to the session's recalled memories first.
- Produces: `layoutGraph(nodes, links, { width, height, ticks }) → Map<key, { x, y }>`. It is the POC's force layout: repulsion `(w*h)/120*alpha/d²`, spring length `max(48, min(w,h)/5)`, centring, alpha decay 0.985. It is a pure function with no DOM, so tests can run it with a fixed tick count.
- Produces: `<CopilotMemories repositoryId sessionMemoryIds />`, which has a `List` / `Graph` segmented control (Primer `SegmentedControl`; the choice persists per viewer in localStorage key `replica-memory-view`). List is Task 7's `MemoryCard`s. Graph is an SVG:
  - node kinds: memory, person (owner), source and topic (entity), each a Primer token colour with a shape difference, so colour is never the only cue
  - hovering or focusing a node highlights its neighbours; Enter/Space selects it; dragging uses pointer capture, and a press without movement selects
  - the selected memory's `MemoryCard` (Keep / Forget / Undo) shows beside the graph; nodes of a forgotten memory fade, and Undo restores them
  - a legend sits under the SVG; every node has an `aria-label` (`Memory: <title>`, `Person: <login>`, …); a text summary "N memories link to <topic>" is announced for the focused topic
  - `Expand` opens a Primer `Dialog` with a larger graph; Escape or Close returns focus to `Expand`
  - memories that Copilot used in this session (`sessionMemoryIds`) carry a ring
- Motion: the layout animates with requestAnimationFrame for 40 ticks, then settles. Under reduced motion it computes 300 ticks synchronously and renders once.
- The tab shows a count badge (`Memories 6`). With no in-effect memories it isn't rendered.

- [ ] **Step 1: Write failing tests:**
  - `graph route returns only in-effect memories and valid edges`
  - `graph route never returns another repository's entities` (404/empty)
  - `read-only member can read the graph but keep is 403`
  - `layoutGraph is deterministic for a fixed seed and keeps every node inside the box`
  - `forget fades the memory's nodes and undo restores them`
  - `keyboard: Tab reaches nodes, Enter selects, Escape closes Expand and returns focus`
  - `reduced motion renders the settled layout without requestAnimationFrame`
  - `no memories → no Memories tab`
- [ ] **Step 2:** run → FAIL. **Step 3:** implement; stories cover empty, 6 memories (the POC set), 200 entities, dark mode and reduced motion. **Step 4:** PASS, and `npm run storybook:build` succeeds.
- [ ] **Step 5: Commit** `feat(hub): Memories canvas tab with list and graph views`.
