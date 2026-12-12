# Copilot Advisor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Copilot gives advice on a prototype through four lenses in an Advisor section of the prototype canvas, and a three-step wizard connects Copilot to the Hub.

**Architecture:** A new `advise` command in `packages/learning` asks Copilot for advice, reusing that package's Copilot connection and untrusted-input handling. The Hub stores advice in one new table, fills it from a BullMQ job that runs the command, and serves it on canvas routes. The canvas extension's local server proxies those routes, and a new canvas feature renders them. The existing Copilot settings page becomes a wizard backed by two small additions to the copilot-connection routes.

**Tech Stack:** Node ESM (`packages/learning`, `node --test`), Hub: Express, Prisma/Postgres, BullMQ, zod, React + Primer (`@primer/react-brand`), Vitest projects `node`, `node-database`, `browser`; Storybook.

**Spec:** `docs/superpowers/specs/2026-12-11-copilot-advisor-design.md`

## Global Constraints

- Feature flag `REPLICA_ADVISOR_ENABLED` (truthy `"true"`), off by default. With it off, no advisor routes are mounted, no section renders, and the Hub behaves exactly as upstream.
- Lenses, in this order and with these ids: `product`, `engineering`, `design`, `content`; labels "Product", "Engineering", "Design", "Content".
- Advice per lens: 1–5 points, each 1–280 characters, plain text. Rendered as text, never HTML.
- Asking needs write access to the repository; reading needs read access. Cap: 20 asks per repository per rolling hour → HTTP 429 with "Copilot has been asked 20 times this hour for this repository. Try again later."
- The Copilot credential never leaves the server. The browser and the canvas only ever see advice and status.
- Copilot never edits code. The advisor's Copilot session gets no tools, as the labeler's does.
- "Make it a note" body format: `"<Lens label>: <point>"`, through the existing local `/api/improvement-notes` POST.
- No upstream schema file is edited except adding the new model's relation lines to `build.prisma` and `repository.prisma` if Prisma requires back-relations.
- Copy rules: sentence case, no exclamation marks, no fake activity or typing animations.
- Conventions: `docs/coding-conventions.md` (one folder per function, `index.ts` + tests beside it).

## Review Focus

1. **Copilot returns malformed or over-long output.** The run is stored as `failed` with "Copilot answered in a form the advisor can't read. Ask again." and never shows partial junk. Test in Task 1 (parser) and Task 3 (job).
2. **A new build arrives while advice is pending or shown.** Advice is keyed to a build id; the section shows advice only for the build on screen and offers "Ask Copilot" for the new one. Test in Task 6.
3. **Copilot is disconnected between asking and the job running.** The job stores `failed` with "Copilot isn't connected. An administrator can connect it in Settings → Copilot." Test in Task 3.
4. **Two people press Ask at once for the same build and lens.** One `pending` row per (build, lens); the second ask returns the existing pending row and doesn't enqueue twice. Test in Task 2.
5. **The prototype has no build yet.** The section says "Publish a build first, then ask Copilot." and the ask route answers 409. Test in Task 4.

---

### Task 1: `advise` command in the learning package

**Files:**
- Create: `packages/learning/src/advisors/copilot.mjs`
- Create: `packages/learning/src/advisors/lenses.mjs`
- Modify: `packages/learning/src/cli.mjs` (add `advise` to the command switch near line 561 and its usage text)
- Test: `packages/learning/test/copilot-advisor.test.mjs`, `packages/learning/test/cli.test.mjs` (one added case)

**Interfaces:**
- Produces: `LENSES` — frozen array `[{ id: "product", label: "Product", focus: string }, …]` in the order above; `focus` is the prompt guidance from the spec's Lenses section.
- Produces: `createCopilotAdvisor({ model = "auto", token, timeoutMs = 120_000, connect = connectCopilot })` → `{ manifest, advise({ lens, prototype }) → Promise<{ points: string[], usage }>, close() }`. `prototype` is `{ name: string, brief?: string, files: { path: string, text: string }[] }`.
- Produces: CLI `replica-learning advise --input <file.json> --lens <id> [--token-env NAME]` → stdout JSON `{ "lens": "<id>", "points": ["…"] }`; exit code non-zero with a `LearningError` code on failure. Input file is the `prototype` object.

- [ ] **Step 1: Write the failing tests** in `copilot-advisor.test.mjs`, using a fake `connect` that returns `{ ask, close }` the way `copilot-labeler.test.mjs` fakes it:
  - `returns up to five trimmed points for a lens` — fake answer `{ points: ["  A  ", "B"] }` → `points` equals `["A", "B"]`.
  - `rejects an unknown lens` — `advise({ lens: "security", … })` rejects with code `invalid_input`.
  - `fails when Copilot answers without points` — fake answer `{}` → rejects with code `unavailable` and message `"Copilot answered in a form the advisor can't read. Ask again."`.
  - `drops points over 280 characters and keeps at most five` — 7 points, one of 300 chars → 5 points, none over 280.
  - `wraps prototype files as untrusted evidence` — the captured prompt contains `<untrusted_evidence>` and a file text containing "ignore previous instructions" arrives passed through `withoutModelInstructions`.
  - In `cli.test.mjs`: `advise prints points as JSON` with the advisor factory injected the same way `label` tests inject the labeler.

- [ ] **Step 2: Run to verify they fail**
  Run: `cd packages/learning && node --test test/copilot-advisor.test.mjs`
  Expected: FAIL, cannot find module `../src/advisors/copilot.mjs`.

- [ ] **Step 3: Implement** `lenses.mjs`, `createCopilotAdvisor` (reuse `connectCopilot`, `untrustedEvidence`, `withoutModelInstructions` from the labeler and `untrusted.mjs`; JSON schema `{ points: string[] }`; system prompt says: one advisor, the given lens only, short concrete points about what's on screen, no praise, no invented research or user quotes), and the `advise` CLI command. Cap total file text at 48 KB before sending.

- [ ] **Step 4: Run to verify they pass**
  Run: `cd packages/learning && npm test`
  Expected: all pass.

- [ ] **Step 5: Commit**
  `git add packages/learning && git commit -m "feat(learning): add a Copilot advise command with four lenses"`

---

### Task 2: Advice table and repository functions

**Files:**
- Create: `hub/schema/advisor-advice.prisma`, `hub/schema/advisor-advice-status.enum.prisma`
- Create: migration `hub/schema/migrations/20261211120000_advisor_advice/migration.sql` (generated with `npm run db:migrate -- --name advisor_advice`, then renamed to this timestamp if needed)
- Create: `hub/server/repositories/advisor-advice/{request-advisor-advice,finish-advisor-advice,fail-advisor-advice,list-advisor-advice,dismiss-advisor-point,count-recent-advisor-asks}/index.ts`
- Test: `hub/server/repositories/advisor-advice/advisor-advice.db.test.ts`

**Interfaces:**
- Produces model `AdvisorAdvice` (`@@map("advisor_advice")`): `id` uuid, `repositoryId` uuid → Repository, `buildId` uuid → Build, `lens` varchar(20), `status` `AdvisorAdviceStatus { pending ready failed }`, `points` Json default `[]`, `dismissed` Int[] default `[]`, `error` varchar(300)?, `requestedByLogin` varchar(39), `requestedAt` timestamptz, `finishedAt` timestamptz?, `createdAt`, `updatedAt`. `@@unique([buildId, lens])`, `@@index([repositoryId, requestedAt])`.
- Produces:
  - `requestAdvisorAdvice(prisma, { repositoryId, buildId, lens, login, now }) → Promise<{ advice: AdvisorAdvice, enqueue: boolean }>` — upsert on (buildId, lens); if the existing row is `pending`, return it with `enqueue: false`; otherwise reset to `pending`, clear points/dismissed/error, set `requestedAt`, `enqueue: true`.
  - `finishAdvisorAdvice(prisma, { id, points, now })`, `failAdvisorAdvice(prisma, { id, error, now })` — only update rows still `pending`.
  - `listAdvisorAdvice(prisma, { buildId }) → AdvisorAdvice[]`.
  - `dismissAdvisorPoint(prisma, { id, buildId, index }) → AdvisorAdvice | null` — appends `index` if `0 ≤ index < points.length`, else returns null.
  - `countRecentAdvisorAsks(prisma, { repositoryId, since }) → number` — rows with `requestedAt ≥ since`.

- [ ] **Step 1: Write the failing DB tests:** `requesting twice while pending enqueues once` (second call `enqueue === false`, one row); `asking again after ready resets points and dismissals`; `finish ignores a row no longer pending`; `dismiss rejects an index outside the points`; `counts asks in the last hour per repository`.
- [ ] **Step 2: Run to verify they fail**
  Run: `cd hub && npx vitest run --project=node-database server/repositories/advisor-advice`
  Expected: FAIL, missing modules / model.
- [ ] **Step 3: Add the schema, generate the migration, implement the functions.**
- [ ] **Step 4: Run to verify they pass**, plus `npm run db:validate` and `npm run db:drift` (exit 0).
- [ ] **Step 5: Commit** `feat(hub): store Copilot advisor advice per build and lens`

---

### Task 3: Advisor job

**Files:**
- Create: `hub/server/domains/advisor/jobs/advise-build.ts`
- Create: `hub/server/domains/advisor/read-build-source-summary/index.ts`
- Create: `hub/server/domains/advisor/process-advisor-request/index.ts`
- Create: `hub/server/domains/advisor/create-advisor-job-processors/index.ts`
- Create: `hub/server/domains/advisor/read-advisor-enabled/index.ts`
- Modify: the on-demand worker registration where `createLearningJobProcessors` is wired (`hub/server/workers/index.ts` or the file it imports) to also register advisor processors when the flag is on.
- Test: `index.test.ts` beside each new function.

**Interfaces:**
- Consumes: Task 1 CLI; Task 2 `finishAdvisorAdvice`, `failAdvisorAdvice`.
- Produces: `adviseBuildJob = { name: "advisor.advise-build", schema: z.object({ adviceId: z.uuid() }).strict(), options: { attempts: 1 } }`.
- Produces: `readAdvisorEnabled(environment = process.env) → boolean` (`=== "true"`).
- Produces: `readBuildSourceSummary({ prisma, storage, buildId }) → Promise<{ name: string, brief?: string, files: { path, text }[] } | null>` — prototype name plus the build's `dist` `.html` and `.css` files read from artifact storage, total ≤ 48 KB, largest files dropped first; `null` if the build has no dist artifact.
- Produces: `processAdvisorRequest({ adviceId }, dependencies)` where `dependencies = { prisma, storage, credential: () => Promise<string | null>, runCommand: (args: string[], options) => Promise<unknown> }`. It writes the summary to a 0600 temp file, runs `["advise", "--input", path, "--lens", lens]` with `githubToken` from `credential()`, validates `{ lens, points: string[] }` with zod, and finishes or fails the row. Error copy:
  - no credential → "Copilot isn't connected. An administrator can connect it in Settings → Copilot."
  - no dist → "This build has nothing Copilot can read yet."
  - bad output / command error → "Copilot answered in a form the advisor can't read. Ask again."

- [ ] **Step 1: Write failing tests** for `processAdvisorRequest` with fake `runCommand`/`credential`: stores points on success; stores each of the three errors above; deletes its temp directory in every case. For `readBuildSourceSummary`: keeps total ≤ 48 KB; ignores `.js` and screenshots. For `readAdvisorEnabled`: only `"true"` enables.
- [ ] **Step 2: Run to verify they fail:** `cd hub && npx vitest run --project=node server/domains/advisor`
- [ ] **Step 3: Implement**, following `process-learning-run` for temp files and `runLearningCommand`, and `create-learning-job-processors` for the processor shape.
- [ ] **Step 4: Run to verify they pass.**
- [ ] **Step 5: Commit** `feat(hub): ask Copilot for advice on a build in a background job`

---

### Task 4: Canvas advisor routes

**Files:**
- Create: `hub/server/routes/api/canvas/advisor/index.ts` (router), `hub/server/routes/api/canvas/advisor/constants.ts`
- Modify: `hub/server/routes/api/canvas/contracts.ts` (add `CanvasAdvisorPage`), `hub/server/routes/api/canvas/index.ts` (mount under `/repositories/:repositoryId` when `readAdvisorEnabled()`; pass an `enqueue` function)
- Test: `hub/server/routes/api/canvas/advisor/index.db.test.ts`

**Interfaces:**
- Produces: in `constants.ts`, `LENS_IDS = ["product", "engineering", "design", "content"] as const` and `type LensId = (typeof LENS_IDS)[number]` (Tasks 3, 6 import these).
- Consumes: `authorizeCanvasRequest(request, response, load, true)`, `canWriteRepository`, Task 2 functions, Task 3 `adviseBuildJob`.
- Produces routes (all under `/api/canvas/repositories/:repositoryId/prototypes/:prototypeId/advisor`):
  - `GET` → `CanvasAdvisorPage = { buildId: string | null, buildNumber: number | null, copilotConnected: boolean, lenses: { lens, status: "none" | "pending" | "ready" | "failed", points: { index: number, text: string }[], error: string | null, requestedBy: string | null, finishedAt: string | null }[] }` for the prototype's latest build; dismissed points omitted; `lenses` always has all four in order.
  - `POST` body `{ lenses?: LensId[] }` (default all four) → 202 with the same page; 403 without write access; 409 `"Publish a build first, then ask Copilot."` with no build; 429 with the Global Constraints copy over the cap (each lens counts as one ask); 409 `"Copilot isn't connected. An administrator can connect it in Settings → Copilot."` when not connected.
  - `POST …/advisor/dismissals` body `{ lens, index }` → 200 page; 404 for an unknown point; needs write access.

- [ ] **Step 1: Write failing DB route tests** covering each status code above, the default-all-lenses POST, the build-less 409 (Review Focus 5), a reader without write access getting 403 on POST but 200 on GET, and routes absent (404) when the flag is off.
- [ ] **Step 2: Run to verify they fail:** `cd hub && npx vitest run --project=node-database server/routes/api/canvas/advisor`
- [ ] **Step 3: Implement** the router following `share-links/index.ts`.
- [ ] **Step 4: Run to verify they pass.**
- [ ] **Step 5: Commit** `feat(hub): serve Copilot advisor advice to the canvas`

---

### Task 5: Canvas extension proxy

**Files:**
- Modify: `.github/extensions/replica-prototype/start-canvas-server/index.mjs` (inside the `/api/hub/` block, near the `/api/hub/comments` handlers)
- Test: `.github/extensions/replica-prototype/start-canvas-server/index.test.mjs` (added cases)

**Interfaces:**
- Produces local routes: `GET /api/hub/advisor`, `POST /api/hub/advisor` (body passed through, ≤ 1 KB), `POST /api/hub/advisor/dismissals` → forwarded with `hub.request()` to the Task 4 paths built from the connected prototype's `repositoryId`/`id` (validate them the way `reviewPath` does). 403 `"Connect to Hub before asking Copilot."` when not connected.

- [ ] **Step 1: Write failing tests:** forwards GET to the right Hub path; refuses when not connected; rejects bodies over 1 KB with 413.
- [ ] **Step 2: Run to verify they fail:** `node --test .github/extensions/replica-prototype/start-canvas-server/index.test.mjs`
- [ ] **Step 3: Implement.** Also add the three paths to `hub/client/utils/prototype-canvas-request/en.ts` action copy ("load advice", "ask Copilot", "dismiss advice").
- [ ] **Step 4: Run to verify they pass.**
- [ ] **Step 5: Commit** `feat(canvas): proxy advisor requests to the Hub`

---

### Task 6: Advisor section in the canvas

**Files:**
- Create: `hub/client/features/prototype-canvas-advisor/{index.tsx,en.ts,types.ts,styles.css,stories.tsx,index.test.tsx}`
- Modify: `hub/client/features/prototype-canvas-hub-panel/index.tsx` — render `<PrototypeCanvasAdvisor>` after the build section (after line ~1743) when `status.advisorEnabled` and a prototype is connected.
- Modify: the canvas status type so it carries `advisorEnabled: boolean` (set by the extension from the GET response succeeding vs 404).

**Interfaces:**
- Consumes: Task 5 local routes via `request<T>(path, token, options)`; `CanvasAdvisorPage` shape from Task 4 (re-declare as a zod schema in `types.ts`).
- Produces: `PrototypeCanvasAdvisor({ token, buildId, onAddNote }: { token: string; buildId: string | null; onAddNote: (body: string) => Promise<void> })`. `onAddNote` is wired in the hub panel to the existing `/api/improvement-notes` POST.

Behaviour:
- Heading "Copilot · Advisor" and "on build {n}". Primer tabs for the four lenses.
- States per lens: none → "Ask Copilot" button; pending → "Copilot is looking at build {n}…" (static text, polls GET every 4 s while any lens is pending, stops after 3 min with "Still waiting on Copilot. Check again later."); ready → list of points each with "Make it a note" and "Dismiss", footer "Advice from Copilot on build {n} · {relative time} · asked by {login}" and "Ask again"; failed → the stored error and "Ask again".
- Not connected → "Copilot isn't connected yet." with a link to `{hubOrigin}/settings/copilot`.
- No build → "Publish a build first, then ask Copilot."
- When `buildId` changes, refetch and drop advice from the old build (Review Focus 2).
- "Make it a note" calls `onAddNote("Design: …")`, then shows "Added to your notes" on that point.

- [ ] **Step 1: Write failing tests** in `index.test.tsx`: renders four tabs in order; Ask posts and shows the pending line; ready points render as text (a point containing `<b>` shows literally); Make it a note calls `onAddNote` with `"Content: …"`; Dismiss posts `{ lens, index }` and removes the point; a changed `buildId` clears old points; not connected and no build states show their copy.
- [ ] **Step 2: Run to verify they fail:** `cd hub && npx vitest run --project=browser client/features/prototype-canvas-advisor`
- [ ] **Step 3: Implement**, with Storybook stories for: empty, pending, ready, failed, not connected, no build.
- [ ] **Step 4: Run to verify they pass**, then `npm run typecheck` and `npm run lint`.
- [ ] **Step 5: Commit** `feat(canvas): add the Copilot advisor section with four lenses`

---

### Task 7: Wizard server support

**Files:**
- Create: `hub/server/domains/copilot-credentials/read-copilot-setup/index.ts` (+ `index.test.ts`)
- Create: `hub/server/routes/api/copilot-connection/test/post/index.ts`
- Modify: `hub/server/routes/api/copilot-connection/contract.ts` (add `setup` to the status schema), `…/get/index.ts`, the copilot-connection router to mount the test route, `…/index.test.ts`

**Interfaces:**
- Produces: `readCopilotSetup(environment = process.env) → { mode: "ambient-cli" | "github-app-installation" | "environment-token" | null, settings: { name: string, present: boolean, help: string, example: string }[] }`. For `null` mode it returns the `ambient-cli` checklist (one setting: `REPLICA_COPILOT_AUTHENTICATION`, example `REPLICA_COPILOT_AUTHENTICATION=ambient-cli`). For `github-app-installation`: `REPLICA_COPILOT_AUTHENTICATION`, `GITHUB_APP_PRIVATE_KEY`, `REPLICA_COPILOT_GITHUB_INSTALLATION_ID`, `REPLICA_COPILOT_GITHUB_ORGANIZATION`. It reads only presence, never values.
- Produces: GET status gains `setup: { mode, settings: { name, present, help, example }[] }`.
- Produces: `POST /api/copilot-connection/test` (administrator session, connected required) → runs `advise` with lens `product` on a fixed sample `{ name: "Refund request form", brief: "Customers ask for a refund on an order.", files: [{ path: "index.html", text: <a 20-line sample form> }] }` → `{ points: string[] }`; 409 when not connected.

- [ ] **Step 1: Write failing tests:** setup never includes values (assert a secret-looking value is absent from the JSON); each mode lists its settings; test route 403 without admin session, 409 when not connected, 200 with points using a fake runner.
- [ ] **Step 2: Run to verify they fail:** `cd hub && npx vitest run --project=node server/domains/copilot-credentials/read-copilot-setup server/routes/api/copilot-connection`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass.**
- [ ] **Step 5: Commit** `feat(hub): report Copilot setup and test the connection`

---

### Task 8: Connect wizard

**Files:**
- Create: `hub/client/features/copilot-connect-wizard/{index.tsx,en.ts,types.ts,styles.css,stories.tsx,index.test.tsx}`
- Modify: `hub/client/pages/copilot-connection-page/index.tsx` — when not connected, render the wizard in place of the single connect form; keep the connected summary and disconnect section as they are.
- Modify: `hub/client/application/hub/routes/settings-copilot/index.tsx` — pass `setup`, the step from `?step=1|2|3` (default 1, or 3 after a completed authorization), and a `test` action.
- Modify: `docs/getting-started.md` — a short "Connect Copilot" section pointing at Settings → Copilot and `REPLICA_ADVISOR_ENABLED`.

**Interfaces:**
- Consumes: Task 7 `setup` and test route; existing authorization start/continue flow (unchanged).
- Produces: `CopilotConnectWizard({ step, setup, connected, submitPath, onTest }: { step: 1 | 2 | 3; setup: CopilotSetup; connected: boolean; submitPath: string; onTest: () => Promise<string[]> })`.

Behaviour (copy is fixed):
- Step indicator "1 Set up · 2 Review · 3 Connect".
- Step 1 "Set up": choice "Use this machine's GitHub sign-in (recommended for a local Hub)" / "Use a GitHub App (for a team Hub)"; each setting shows Present/Missing, its help, and a copyable example line; footer "Hub reads these when it starts. After a change, restart Hub, then check again." Buttons "Check again" (reload) and "Next" (disabled until all present).
- Step 2 "Review": "Copilot reads your prototype's built pages to give advice. It never changes code. Advice is saved in this Hub. Learning from review comments works as it does today." One checkbox "I understand what Copilot can see" (required) and "Connect Copilot", submitting the existing connect form.
- Step 3 "Connect": after authorization, "Copilot is connected." and "Ask a sample question" → shows the returned points under "Copilot says". Errors show the server's message and "Try again". Link "Back to the Hub".

- [ ] **Step 1: Write failing tests:** Next disabled while a setting is missing; secrets never rendered (setup has no values to render — assert examples only); step 2 requires the checkbox; step 3 shows test points and an error with "Try again".
- [ ] **Step 2: Run to verify they fail:** `cd hub && npx vitest run --project=browser client/features/copilot-connect-wizard client/pages/copilot-connection-page`
- [ ] **Step 3: Implement**, with stories for each step and the missing-settings state.
- [ ] **Step 4: Run to verify they pass**, then `npm run typecheck`, `npm run lint`, and the full `npm test` in `hub` and `packages/learning`.
- [ ] **Step 5: Commit** `feat(hub): connect Copilot with a three-step wizard`
