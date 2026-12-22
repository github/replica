# Hub testing and operations

These checks cover the Hub API, database setup, and frontend. See [Architecture](architecture.md) for the features that are implemented.

Run commands directly from `hub/` after `npm ci`. For database tests, also install the learning runtime as described in [Development](development.md), start PostgreSQL, and set `TEST_DATABASE_URL` as described in [parallel database tests](#parallel-database-tests). For the drift check, set `SHADOW_DATABASE_URL` as described in [migration drift](#migration-drift):

```sh
npm run lint
npm run db:validate
npm run typecheck
npm test
npm run db:drift
npm run test:database
npm run build
npm run storybook:build
```

`npm test` runs API and utility tests in Node.js and frontend tests in jsdom, which provides a browser-like environment. Neither requires PostgreSQL. To run a focused API check, use `npm test -- server/create-app/index.test.ts`. HTTP tests listen on temporary loopback ports and close their servers afterward.

The API health check proves only that Express responds. Product API routes that have not been built must return 404.

Run `npm run image:check` with a Docker-compatible daemon to build the production image and exercise role provisioning, repeated setup, runtime data access and denied schema changes, queue processing, readiness, serving, and shutdown against disposable PostgreSQL. It creates uniquely named resources and removes them afterward. The image compiles the Hub runtime only; the normal `build` command also checks the frontend, test tooling, and shared extension.

The image smoke test waits for PostgreSQL's TCP listener. Its temporary initialization server accepts Unix-socket connections before the database is ready for connections from other containers.

Installation generates Prisma Client without a database connection. Client tests check reuse across development reloads, production behavior, and errors for missing configuration.

## Clean test cases

[The shared setup](../test/setup.ts) and Vitest configuration reset test state before every case:

- Reset mocks and restore spies, stubbed globals, and stubbed environment variables.
- Restore real timers and clear the module cache.
- Clear browser storage, navigation state, selections, and leftover document content.

React Testing Library also unmounts rendered components after cases.

Arrange each case's inputs and records inside that case. Act through its public interface, then assert the result. Do not depend on records, mocks, or effects left by another case. Use `beforeEach` only for repeated setup, not to hide a case's important inputs. Avoid local `afterEach` and `afterAll` for state already reset globally.

Tests must release resources they create, such as servers, files, sockets, and event listeners. Use `try/finally` or register disposal with Vitest's `onTestFinished` when creating the resource. Clearing the module cache only affects subsequent imports. Reset any deliberately shared fixture state before each case.

## Parallel database tests

Each test run uses separate databases so parallel tests cannot change another worker's records or clear the development database. Vitest runs files in parallel in [forked worker processes](https://vitest.dev/config/pool). Cases within a worker run sequentially, including cases marked concurrent, so database resets cannot erase another case's records. Use `--maxWorkers` to set file-level parallelism.

Execution environment and database access are separate choices:

| Environment | Without PostgreSQL | With PostgreSQL    |
| ----------- | ------------------ | ------------------ |
| Node.js     | `node`             | `node-database`    |
| jsdom       | `browser`          | `browser-database` |

Use `.test.ts` or `.test.tsx` for ordinary cases. Use `.db.test.ts` or `.db.test.tsx` to opt into database access. Server and test-infrastructure files run in Node.js. Frontend and Storybook files run in jsdom, except the utility cases listed in `vitest.config.ts` for Node.js. Each file runs in exactly one project.

`npm test` selects `node` and `browser` without requiring PostgreSQL. `npm run test:database` selects both database-enabled projects. To select one project, run `npx vitest run --project=node-database --passWithNoTests` or use `--project=browser-database` instead.

Start the PostgreSQL service as described in [Development](development.md) and set `TEST_DATABASE_URL` using `.env.example`. The devcontainer supplies this variable. Use a local database user with permission to create and drop databases, never a production connection. The learning database grant test also creates a temporary login role, so its user needs `CREATEROLE`.

The database command fails when it finds no database tests, so a broken file pattern cannot pass CI. A project without matching files, such as `browser-database` today, does not fail the command when the other project has tests. The job integration cases exercise real PostgreSQL queues, schedules, and database resets.

To check private preview publication and playback, run `npm run test:database -- server/domains/github-builds/import-github-workflow-run/index.db.test.ts`. The tests use synthetic GitHub Builds and separate artifact stores, including a filesystem preview destination on Linux. The playback case exercises the one-click Hub handoff, the reader's same-site return, renewal, and the shared reader over loopback HTTP. It does not check browser cookie, form, or content security policy enforcement, deployed HTTPS ingress, or Azure managed identity and Blob permissions.

Database-enabled jsdom tests use the browser setup and database hooks together. They can arrange records through server code, but frontend code must not import server modules. The setup does not start an API or connect frontend requests to one.

The database setup follows this lifecycle:

1. Before workers start, setup creates a template database with a unique name for each project and run. It deploys the committed Prisma migrations and BullMQ's migrations, closes those setup connections, then copies the template for every worker slot.
2. Each worker receives its own `DATABASE_URL` before application modules load. Setup uses Vitest's [`VITEST_POOL_ID`](https://vitest.dev/guide/migration/jest#envs), which stays within the configured worker limit.
3. Before every case, setup empties application and job tables across user schemas and resets generated identity counters. It preserves `public._prisma_migrations` and `bullmq.migration`. Each case creates its own records; there is no shared seed data.
4. After the run, teardown drops only the databases it created, even if tests left connections open.

Unique database names also isolate simultaneous runs. Before clearing tables, cleanup checks that the database name belongs to the test namespace and matches the connected database.

The helpers under `test/` prepare databases before Prisma Client and application code load. They are test infrastructure, not application repositories, integrations, utilities, or domains. Runtime code must not import them.

Hub CI runs database tests against PostgreSQL 18 on every supported Node major and against PostgreSQL 17 on one Node major.

Job tests use each worker's resolved `DATABASE_URL`, never `TEST_DATABASE_URL`. Close their consumers, queues, and owned connections before the next case's reset; clearing the module cache does not stop running jobs. See [Background jobs](background-jobs.md#tests) for job-specific lifecycle rules.

Use `test/database/get-database-url` to read the worker URL and `test/jobs/open-queue` for a queue that closes at test completion. Tests that reset data mid-case must create and close their queues explicitly before resetting.

## Migration drift

`npm run db:drift` applies the committed migrations to a shadow database and fails if the result differs from the Prisma schema. Create an empty database that Prisma may reset, never one with data you need, and point `SHADOW_DATABASE_URL` at it. With the development database from `.env.example`:

```sh
psql postgresql://replica:replica@127.0.0.1:5432/postgres -c 'CREATE DATABASE prisma_shadow'
SHADOW_DATABASE_URL=postgresql://replica:replica@127.0.0.1:5432/prisma_shadow npm run db:drift
```

Hub CI runs this check in each database test job before the tests. If it reports a difference, add a migration or correct the schema so both describe the same database.

## Local browser smoke test

Run this check on Linux with `playwright-cli` and its Chromium browser installed. Point `TEST_DATABASE_URL` at a disposable PostgreSQL server on loopback with permission to create and drop databases. From `hub/`:

```sh
npm run build:runtime
npm run test:local
```

The test starts the built client and Express on one loopback port with an isolated PostgreSQL worker database. It signs in as the fixed local administrator, scrolls the shared content area to the last row in **Edit prototype listings**, registers a draft, and verifies its gallery listing and audit record. It scrolls to **Hide welcome** on a narrow screen, hides **Welcome**, and revisits the direct page. It opens a named template from the latest successful default-branch Build, and copies a prompt including the current preview route. It opens **Canvas connections** and opens a prototype directly from the list. In the hosted Build's **Options**, it verifies that the app-owned value appears without a startup write and that Reset writes the declared default. It exercises public sharing in a second signed-out browser context. Reloading after revocation must no longer open the preview. No `.env` or external account is needed. The test removes its database, private storage, and browser session.

The test seeds a small SQL fixture and saved preview bytes, not a Git history. Use the [local Build workflow](development.md#build-local-prototype-repositories) to check Git discovery, Build execution, screenshot capture, and packaging separately. Use [Storybook](storybook.md) to inspect loading, error, and recovery states without an API. Use request and integration tests to verify how HTTP responses, session changes, and saved records produce those states.

## Recorded Hub flows

Use recorded flows to show a Hub or canvas journey and its outcome. Each journey covers one user task across a few pages.

- **Hub navigation:** sign in locally, find a prototype, hide Welcome, and switch themes.
- **Repository settings:** edit branch exclusions up to the pull request step.
- **Prototype work:** register a listing, write a prototype brief with details, and open an older Build.
- **Review and sharing:** review a prototype, manage review comments, work through review notifications, and share a prototype with its options and delete its link.
- **Security audit:** sign in, sign out, and verify both actions in the Hub audit.
- **Learnings:** accept a suggested learning from a local store and verify its active state and decision history after returning to the list. Learning settings, evaluations, and Hub agent connections need a GitHub repository ID, so this local journey does not cover them.
- **Canvas:** approve a connection in Hub, find it from Settings and the older Canvas settings address, revoke it, change, keep and reset canvas Controls, resolve Pick & polish notes and request publication, and send a prototype brief with details.

Each permanently registered `.flow.ts` has a `.coverage.json` sidecar listing the exact files and directories that affect it. Hub CI reads those sidecars from the PR head, records matching journeys, and reports relevant changed paths that match no journey. Add a sidecar when adding a permanent flow.

By default a flow runs the built client and API against a fresh PostgreSQL database and synthetic preview files. It does not use a developer database, an existing browser session, or mocked product responses. The Inbox journey seeds one notification of each kind from synthetic collaborators because local sign-in uses one fixed identity. The branch exclusions journey is the exception to unmocked responses: local Hub cannot reach GitHub, so the recorder presents the local repository as GitHub-connected and answers the settings read with synthetic configuration. It blocks the proposal request and stops before **Create pull request**, so it never creates a branch or pull request.

Canvas flows start the packaged canvas server. A stand-in session captures prompts instead of calling Copilot. The Pick & polish stand-in reads the dispatched batch, edits the temporary checkout, and reports results through the extension. This shows how the canvas displays results and updates the preview, not how Copilot applies a skill. The journey then uses synthetic remote status to request publication with an uncommitted file. Nothing commits, pushes, or publishes. The canvas creation journey pairs with local Hub and captures the brief without creating a prototype. Local Hub does not cover hosted sign-in. Existing jsdom route tests remain the fast contract checks. Build-action screenshots still capture prototype Builds, not Hub journeys.

For recording, inspection, and inline PR publication, follow the [Hub flow evidence process](../../processes/record-hub-flow-evidence.md).

The `canvas-review-in-hub` journey pairs the packaged canvas with a real local Hub, posts an anchored comment from the canvas, then opens the same thread on its Build in Hub. `test/with-local-canvas-hub` supplies the two servers, an isolated Git checkout, and a Build at that checkout's HEAD. The recorder follows the canvas's links in one browser tab instead of launching the desktop browser or dispatching work to Copilot.

Use the supported Node version, a disposable PostgreSQL server with `CREATEDB` permission, and installed FFmpeg and ffprobe. Follow the [database setup](#parallel-database-tests).

The recorder builds the application before recording and prints a unique `.local/flow-evidence/run-.../` directory. Each journey contains full-resolution 1280 by 720 MP4/H.264 video and named PNG screenshots under `media/`. `journey.json` names the checkpoints and their outcome. `run.json` records the actual checkout commit, uncommitted changes, and whether source changed during recording. Checkpoints pause briefly after the verified state to make the video readable.

Checkpoint PNGs include the recorder cursor, click ripples, and step caption by default. Pass `{ includeOverlays: false }` as the third argument to `checkpoint` when the screenshot should show only product UI; the recorder hides overlays for that PNG and restores them for the video. Keep the default when the cursor or step caption helps explain the interaction. Await each `checkpoint` before starting the next; the recorder rejects overlapping checkpoints.

Flows receive `pause`, `step`, `hover`, `click`, `drag`, and `press` helpers from `recordFlow`. Call `pause` once a page or interaction state is ready; the next cursor movement waits 300 ms. Use `step` to caption the next action. `hover`, `click`, and `drag` move an arrow cursor over 450 ms and move the real mouse only after it arrives. On arrival the cursor changes to the one shown for the target, as listed below. `click` then waits 300 ms and shows three purple rings. The mouse presses 40 ms after the rings begin and releases at 300 ms to trigger the action. `click` refuses disabled targets; use `hover` to show that a control is unavailable. `drag` shows the open hand on the source, presses, moves a closed hand to the destination over 600 ms, and releases. Main-page navigation restores the arrow in place instead of replaying its movement. `press` shows the key or shortcut in the recording; use it for deliberate keyboard behavior, not routine navigation. Native Playwright action decorations are hidden so they do not add a second cursor or slow the video.

Hover and click read the target's cursor after moving the real mouse, so hover styles apply. If a drop removes its destination, the recording restores the arrow.

Cursor images live in `test/flows/create-recorded-interactions/cursors/`, one SVG per CSS cursor name, drawn at native macOS sizes and scaled 1.75 times. Each image needs `width` and `height` attributes, and its hotspot is set in the recorder.

Outside the drag animation, disabled controls take precedence. Next, the recorder uses an explicit CSS cursor other than `auto` or `default`; unsupported values show the arrow. Otherwise, it infers the cursor from the target, checking draggable elements first, then text inputs, clickable controls, and selectable text. CSS `default` suppresses the selectable-text fallback.

| Cursor        | Shown when                                                                                                                        |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `not-allowed` | The target is a disabled or `aria-disabled="true"` control, or its CSS cursor is `not-allowed` or `no-drop`.                      |
| `grabbing`    | During `drag`, or the CSS cursor is `grabbing`.                                                                                   |
| `grab`        | The target is inside a `draggable="true"` element, or the CSS cursor is `grab`.                                                   |
| `text`        | The target is a text field, text area, editable content or a textbox role, or other selectable text, or the CSS cursor is `text`. |
| `pointer`     | The target is a link, button, label, select, or clickable role, or the CSS cursor is `pointer`.                                   |
| `default`     | While the cursor moves, after navigation, and over anything else.                                                                 |

Unlike browsers, recordings show the hand over buttons and the not-allowed cursor over disabled links, so the video shows what the target does.

Failed journeys retain a Playwright trace, failure screenshot, available video and error details under `diagnostics/`; `tests.json` retains Vitest assertions that browser traces do not include. Conversion failures retain the native recording. The automated command records in an owned browser because the canvas does not expose a recording action; it does not attach to the canvas or inherit its authentication.

Upload preparation checks the recorded result, file paths and sizes. Automatic PR Artifacts use a 10 MB limit per file without checking the uploader's GitHub plan or permissions. CI publishes one Artifact per journey to stay within GitHub's 50-attachment limit. For on-demand comment attachments, GitHub allows 10 MB images and 10 MB videos for free plans, or 100 MB videos for eligible paid-plan uploads. The on-demand command detects the owner plan and uploader eligibility. If that information is unavailable, it reports why it uses 10 MB. Oversized evidence fails preparation without clipping or silently degrading the video.

Hub CI's optional **Journey evidence** check compares the pull request with its merge base and records matching registered journeys at the exact pull request head. It reports relevant paths with no matching journey as coverage gaps; it does not run unrelated journeys to fill them. CI does not post inline attachments. If inline media is unavailable, open the check's run summary to download successful recordings and screenshots (14 days), or separate failure diagnostics (3 days). GitHub requires sign-in for artifact downloads and may require approval before running fork workflows. Artifacts on this public repository are not private storage; use synthetic data only. Reruns produce new evidence for that run; use the check for the revision you're reviewing. Failed or missing recordings fail the check, which is not required for merging. Native Windows recording is not validated.

## Shared code

The extension and build action still use Hub's Controls and canvas code. Keep their checks working:

```sh
npm run controls:runtime:test
npm run controls:schema:check
npm run controls:assets:check
npm run controls:test
npm run extension:assets:check
npm run extension:test
npm run canvas:e2e
```

`npm run canvas:e2e` needs the build action's Playwright Chromium; see [the prototype canvas guide](prototype-canvas.md#contributor-workflow).

On native Windows, run `npm run extension:test:windows` from `hub/` with Git for Windows and a supported Node version. It covers credential renewal, reopening local Notes, discovering a running Starter registration or an unregistered checkout server, starting a script in a private Job Object and stopping its process tree, local review source capture with Git line-ending rules, and command failure reporting. It also checks that each local prototype folder keeps its own saved Hub connection and finds it through a link or with different letter case. The tests use disposable files, Git repositories, and local HTTP servers. They do not need Chromium, PostgreSQL, or a full Hub. CI uses the Canvas change detector for this focused job and keeps the full extension suite on Ubuntu.

The Job Object tests start in fresh checkouts and use real listener discovery after launch. The native discovery tests cover the separate scan for existing servers. CI gives the Windows job ten minutes to allow for runner setup and slow Windows process queries.

Run `npm run test:local:prepare` from `hub/` to check local Hub setup. The Windows job runs the existing Git Bash and npm entrypoint test using a disposable Starter checkout. It installs Hub test dependencies, but does not start a database or browser.

Schema changes require `npm run controls:schema:generate`. Source changes that affect generated assets require `npm run controls:build` and `npm run extension:build`, followed by the freshness checks.

## Review

Follow the [shared testing guide](../../docs/testing-and-review.md), the [Storybook screenshot requirements](storybook.md#ui-changes-and-pull-request-evidence), and the root browser workflow. Run `hub/bin/review-prose` from the repository root to inspect changed prose across all projects, then `git diff --check`.

Dependency resolution retains the committed seven-day npm release-age delay. See the [shared dependency policy](../../docs/testing-and-review.md#update-dependencies) for repository-level checks.
