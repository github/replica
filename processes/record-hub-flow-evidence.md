# Record Hub flow evidence

Follow this process when a Hub change needs journey evidence. Record only the journey or journeys whose behavior changed; do not record unrelated journeys. Hub CI does not run recorded journeys. This process explains how to capture, inspect, and publish selected evidence; it does not decide when evidence is required or authorize an upload. For recorder behavior, prerequisites, and limits, see [Recorded Hub flows](../hub/docs/testing-and-operations.md#recorded-hub-flows).

## 1. Record the journey

Use the [database setup](../hub/docs/testing-and-operations.md#parallel-database-tests) with a disposable PostgreSQL server. From `hub/`, install the dependencies, then run only the changed journey by its test name:

```sh
npm ci --engine-strict
npm ci --prefix ../packages/learning --engine-strict
npm ci --prefix ../actions/build --ignore-scripts --engine-strict
npx --no-install playwright install chromium
npm run test:flows -- -t "copies a usable prototype brief"
```

Use the matching recorded test when changing prototype creation. For another changed journey, select its matching test by name; if none exists, add a `.flow.ts` case under `hub/test/flows/`. Record each changed journey separately so its video and screenshots are easy to identify.

Use `recordFlow` to own the local Hub and browser, make changes through the real UI, assert the result, and call `checkpoint` after meaningful states. Prefer mouse interactions; use `press` when the journey verifies keyboard behavior. Do not assert decorative styling or add arbitrary waits for readiness.

The command prints the evidence directory. Confirm `run.json` and the selected `journey.json` report success and that the run was stable. A dirty run is useful for iteration, but is not evidence for an exact clean commit.

## 2. Inspect the evidence

Open each required MP4 and screenshot and check that it shows the intended behavior and outcome. Interactive inspection follows the [browser workflow](../AGENTS.md#browser-validation-and-playwright-fallback). To investigate a failed run, inspect its retained Playwright trace from `hub/`:

```sh
npx --no-install playwright show-trace .local/flow-evidence/RUN/JOURNEY/diagnostics/trace.zip
```

An interrupted or crashed run may lack finalized video and is not successful evidence. Fix the cause and start a new run; previous evidence is not overwritten.

## 3. Publish only when requested

Before an explicitly requested upload, prepare a successful run for the named public PR from `hub/`:

```sh
npm run flows:prepare-upload -- https://github.com/OWNER/REPOSITORY/pull/NUMBER .local/flow-evidence/RUN
```

Preparation does not upload. It checks access and the evidence, then writes `comment.md` and `upload.json`. With a GitHub CLI version supporting `--attach`, change to the run directory before posting so the body's relative image paths match the attachments:

```sh
cd "$RUN"
gh pr comment "$PR_URL" --body-file comment.md \
  --attach ./create-prototype/media/flow.mp4 \
  --attach ./create-prototype/media/choose-template.png
```

Use every selected file listed in `upload.json`, not just the example files. Videos are appended as standalone URLs so GitHub renders players. Read back the exact posted comment, check every attachment, and verify playback. Keep the command's exit status and errors: partial uploads can still create a comment. Inspect that comment before retrying only failed files; never blindly post the whole bundle again.

Publish only reviewed synthetic MP4/PNG media. Never attach traces, logs, copied prompt contents, browser storage, or private issue text. Traces can contain temporary session data even when the visible content is synthetic. Public-repository attachments are publicly accessible. Label a recording from another commit or with uncommitted changes as tooling verification, not proof of the target PR's head.
