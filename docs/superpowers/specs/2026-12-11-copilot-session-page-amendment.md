# Amendment: the start page becomes a Copilot session page

> **Superseded (2026-12-11)** by `2026-12-11-replica-2-copilot-integrated-design.md`. The separate session page at `/repositories/:id/copilot`, its own sessions sidebar and the Delegation card are dropped. The session now happens in place on the template page, inside Replica's existing chrome. Kept for history; do not build from this document.

Amends section 1 ("Start page") of `2026-12-11-copilot-start-memory-graph-design.md`.
Sections 2–4 (memory, graph, patterns) are unchanged; they now appear inside the session thread.

## Why

Daniel asked for the GitHub Copilot desktop app's look and interaction model inside Replica. That model is a sessions sidebar, one thread, one composer and a Changes pane with Create PR.
A proof of concept with this model is live at copilot-poc.danielnclark01.workers.dev (repo `~/copilot-poc`), and it is the visual reference for this amendment.

What the installed app showed (GitHub Copilot 1.7.0, read-only inspection of the bundle and its processes):
- **The app is a thin shell.** It is a Tauri shell over `copilot-runtime --server --stdio` (CLI 1.0.124-3).
  - Sessions, streaming and tool calls are all copilot-runtime JSON-RPC, so the SDK that `packages/learning` already uses reaches them too.
- **Side panes are SDK canvases.** Replica's `.github/extensions/replica-prototype` is already one.
- **Changes is a working-tree diff.** It is the session's uncommitted diff, from a bundled git, and Create PR publishes it.

## Approaches

- **A. Session page in the Hub (chosen by Daniel).** A Primer page at `/repositories/:id/new`, driven by the Hub's server through the SDK, on the person's existing Hub sign-in and Copilot connection.
- **B. Cloudflare POC framed into the Hub.** Rejected:
  - it needs a second OAuth app with repository scope
  - it needs a git checkout in every container
  - framing breaks its sign-in cookie
- **C. Only a canvas in the Copilot desktop app.** Rejected: it doesn't put the experience in the Hub, which is what was asked.

## Daniel's direction (2026-12-11)

- **"The whole of the Replica harness is kept intact."**
  - The session page is added beside what exists today.
  - Nothing is removed, renamed or rerouted.
  - The new-prototype page, the template picker, "Add details", the prompt hand-off, the prototype screen, the canvas and advisor panel, Builds, review threads and the learning pipeline all keep working exactly as they do upstream.
- **"The session is like the example provided."** The session page follows the GitHub Copilot desktop app's model (the screenshot Daniel shared, and the POC).
- **"More motion and smoother interactions"** use anime.js (see Motion below).

## The design

```
┌ Sessions ─────────┬ Kids savings app ──────── [Build it] ┬ ± Changes      × ┐
│ + New prototype   │ (you) A mobile app for kids…        │ Uncommitted 2    │
│ ● Kids savings…   │ › Used 3 team memories · Product    │ src/…/home.tsx   │
│ ○ Faster checkout │ ┃ DELEGATION  I'll build · I won't   │ +8 −2  diff…     │
│                   │ ┃ Before I start: …  [Check again]   │                  │
│                   │ Copilot: streamed markdown…          │                  │
│                   │ (Changes +9 −3)                      │                  │
│ @login            │ [Describe a prototype, or ask…   ↑] │                  │
│                   │  Lenses: Product ▾        Details ▾ │                  │
└───────────────────┴─────────────────────────────────────┴──────────────────┘
```

- **Where it lives.**
  - It's a new route, `/repositories/:id/copilot` (and `/repositories/:id/copilot/:sessionId`), shown only when `REPLICA_ADVISOR_ENABLED` is on.
  - `new-prototype-page` is unchanged. With the flag on, it gains one secondary link, "Start with Copilot", and the repository navigation gains a "Copilot" item. Both are additive.
- **Sidebar.**
  - It has **New prototype** plus this person's sessions for this repository, newest first.
  - A session is the brief conversation for one prototype, stored in the Hub's database and owned by its creator.
  - **Details ▾** in the composer reuses the existing template picker and "Add details" fields; they are imported, not moved.
- **The first message is the brief.**
  - Copilot answers with the brief check already specified: `{willBuild, wontTouch, productPoints, scopeClear}`.
  - The answer renders as the **Delegation** pattern in the thread.
  - Above it sits a collapsed **"Used N team memories · read with <lenses>"** line, which opens to the memory cards with Keep / Correct / Forget.
  - This replaces the automatic as-you-type check. The check now runs once per message the person sends, and still counts against the hourly cap.
- **Later messages stream.**
  - They are a Copilot conversation with the session's history.
  - **Check the plan again** re-runs the brief check over everything the person has said.
  - The lens picker sits under the composer, where the Copilot app shows the model.
- **Build it** sits top right. It is enabled when `scopeClear` is true, and Delegation stays the go button (Daniel's earlier decision).
  - It starts a Copilot **cloud session** (`createSession({ cloud: { repository } })` in SDK 1.0.34+) on a new branch.
    - The prompt carries the brief, the accepted points and the cited memories.
    - The session acts with the person's own token.
  - Its progress messages stream into the same thread.
  - When the person lacks permission to create, or the cloud agent isn't available, it falls back to today's hand-off: copy the prompt, or open in Copilot.
- **Changes pane.**
  - It shows the build branch compared with the default branch, through the GitHub App installation, as unified diffs per file.
  - The **Changes +a −d** chip above the composer opens and closes it. It overlays the thread below 1100px wide.
- **Create PR.**
  - Once the branch has commits, **Build it** becomes **Create PR**, which opens a draft pull request from that branch.
  - If the cloud agent has already opened one, the button becomes **View PR**.
  - The branch flows through Replica's existing pipeline unchanged: deploy, Build, prototype screen, review.
  - The session links to that prototype; the prototype screen links back to its session.
- **Not connected.**
  - When Copilot isn't connected, the thread shows one line and a link to the connect wizard.
  - The composer then falls back to today's prompt hand-off.

## Motion (anime.js v4)

- Add the `animejs` dependency (v4) to the Hub client only.
  - Each animated component wraps its animations in `createScope({ root })` inside `useEffect`, and calls `scope.revert()` on unmount. Nothing animates outside a scope.
  - Animate only `transform` and `opacity`. Durations are 150–320ms, with `outCubic` or `outExpo` for entering and a `createSpring` for state pops.
  - When `prefers-reduced-motion: reduce` is set, every helper is a no-op and content appears at once. A story covers that mode for each state.
- **Moments** (as built in the POC, `~/copilot-poc/public/motion.js`):

  | Moment | Motion |
  |---|---|
  | A message arrives | It rises 10px and fades in |
  | Copilot is thinking | Three dots breathe, staggered |
  | Copilot's reply is streaming | A soft blinking caret sits at the end of the text |
  | The Delegation card arrives | The card fades in, then its headings and items stagger in, then the actions |
  | The memories line opens | The memory cards cascade |
  | The Changes pane opens | It slides in from the right (outExpo), then file headers and the first 40 diff rows stagger |
  | The Changes chip appears | The `+a −d` counts tick up |
  | Build it becomes Create PR | Spring pop on the button and the chip |
  | Any button is pressed | Dips to 0.94 scale and springs back |
  | A new session is added | It slides into the sidebar |
  | A new prototype starts | The empty-state hero settles in |

- These motion helpers live in one module, `hub/client/application/hub/motion/`, so every screen shares the same timing.

## Constraints added

- Everything sits behind `REPLICA_ADVISOR_ENABLED`. With the flag off, the Hub is byte-for-byte upstream behaviour: no route, link or dependency is loaded.
- No existing route, component, API or test is removed or changed in meaning. The existing suites must pass unchanged, and that check is part of every task's review.
- Creating the branch, starting the cloud session and opening the PR use the person's own GitHub authorization. The Hub never acts with app-level write on a person's behalf without it.
- Session text is product content. It is kept until the person deletes the session, and is never sent to the learning store.

## Plan impact

- **Plan 2, Task 9 (Copilot start page) becomes four tasks.** The existing start page is left as it is.
  1. Sessions: table, routes, the `/copilot` page shell and sidebar.
  2. Thread and composer: brief-check message, streaming chat, memories line, Delegation.
  3. Build, Changes and Create PR: cloud session, compare diff, draft PR, links to the prototype.
  4. Motion: the anime.js module and the moments above, with reduced-motion stories.
- Tasks 1–8 and 10 are unchanged.

## Left to the builder

- **Streaming transport.** Server-sent events from an Express route are the expected choice, matching the POC.
- **How a cloud session's events map onto thread messages.** Show tool calls collapsed, as the Copilot app does.
- **Diff rendering.** A Primer-styled table like the POC's. No new diff dependency unless Primer has one.
