# Copilot as trusted advisor — design

Date: 2026-12-11 · Branch: `copilot/advisor` (from `upstream/main` 108fc50) · Status: draft for Daniel's approval

## Intent

The Replica × Ensemble demo replaced Replica's own AI with four invented seats (Product, Forge, Loom, Echo). Daniel wants the demo to use what Replica already is built around: GitHub Copilot. Ensemble is removed. Copilot becomes one **trusted advisor** that looks at a prototype through four lenses — Product, Engineering, Design, Content — and the team decides what to act on. Connecting Copilot must be a short wizard anyone running the Hub can finish.

## Goals

- An **Advisor panel** on the prototype canvas: four lens tabs, each showing Copilot's latest advice on the version on screen.
- A **connect wizard** that replaces the one-form Copilot connection page.
- Built on Replica's existing pieces: the Copilot connection and credential, the improvement threads, the canvas panels, Primer components and tokens.

## Non-goals

- Copilot editing the prototype. The advisor only advises.
- Four separate agents, seats, personas or faces. One Copilot, four lenses.
- Ensemble sessions, proposals, decision history, the Ensemble mark, landing page or brand.
- Changing how Copilot already answers in improvement threads.

## Anti-goals (would be a failure even if it works)

- Advice that looks like it came from people, or invented "research" or user quotes.
- A wizard that ends on an error with no next step (today's "Hub has no configured Copilot token").
- Copilot acting on the prototype without a person choosing to.
- Pulling the Ensemble code back in under another name.

## Constraints

- Upstream-first: minimal changes to existing Replica files; new code in its own feature folders following `docs/coding-conventions.md`. With the advisor flag off, Replica behaves exactly as upstream.
- The Copilot credential stays server-side, through the existing `copilot-credentials` provider and `with-copilot-connection-check`. The browser never sees it.
- Copilot calls run as a background job, the same way learning runs do, not inside a request.
- Advice text is untrusted model output: render as text, never HTML; length-capped like thread replies.
- `ensemble/integration` is left untouched as an archive. This branch starts clean from upstream plus two non-Ensemble fixes (local secrets ignore rules; `DATABASE_URL` schema). The Agent patterns Storybook splash is not carried over.

## Approaches considered

1. **Lenses in the existing threads** — ask Copilot, pick lenses, answers land as tagged thread replies. Least code, closest to upstream, but reads as comments, not an advisor.
2. **Advisor panel on the canvas** *(chosen by Daniel)* — one panel, four lens tabs, latest advice per lens for the current version; accepting a piece of advice turns it into an improvement thread so it flows through Replica's normal review. Visible, clearly "Copilot is my trusted advisor", moderate cost (one table, a few routes, one job).
3. **Keep Ensemble's session engine, swap seats for Copilot** — keeps proposals and history but keeps most of the ~15k lines Daniel asked to remove.

## The design

### Advisor panel (canvas)

```
┌ Copilot · Advisor ───────────── v3 ┐
│ [Product] [Engineering] [Design] [Content]
│ ─────────────────────────────────── │
│ • The empty state never says what to do next.      [Make it a thread] [Dismiss]
│ • Refund reason is free text; a short list would…  [Make it a thread] [Dismiss]
│                                                    │
│ Advice from Copilot on v3 · 2 min ago   [Ask again] │
└─────────────────────────────────────┘
```

- Lives in the prototype canvas (the Copilot canvas extension), next to the existing canvas panels, and uses the canvas's existing sign-in (canvas grant + GitHub repository permission). *(Builder-check call: the canvas is where people already look at prototypes.)*
- Opens from the canvas toolbar.
- Each lens shows 1–5 short points for the version on screen. If there's no advice yet: "Ask Copilot" button. While running: a quiet progress line, no fake typing.
- **Make it a note** adds the point to the author's Pick & polish notes (the existing improvement-note flow), body prefixed with the lens, e.g. "Content: …". That's the list Copilot is asked to fix, so accepting advice is how a person hands work back to Copilot. No upstream schema change. *(Builder-check call: review threads need an element anchor that advice doesn't have.)* **Dismiss** hides the point for this version.
- If Copilot isn't connected: the panel shows one line and a link to the wizard.

### Lenses

One prompt per lens, same Copilot call shape:

- **Product** — intent, scope, success criteria, what's missing from the brief.
- **Engineering** — feasibility, behaviour, states and edge cases, tests.
- **Design** — hierarchy, layout, responsiveness, visual accessibility.
- **Content** — wording, clarity, error and empty-state copy.

Prompts live in one file so they're easy to tune.

### Data

New table `advisor_advice`: id, repository/prototype, build (version), lens, points (JSON array of short strings), status (`pending | ready | failed`), error, requested_by membership, timestamps. Dismissals as a column on the point or a small `dismissed` array. Unique on (build, lens) for the latest; asking again replaces it.

### Server

- Routes under `/api/canvas/advisor`, behind the existing canvas sign-in: request advice for a build (all lenses or one), read advice for a build, dismiss a point. Reading needs read access; **asking needs write access** to the repository, and asking is capped (default 20 requests per repository per hour) because every ask spends the Hub's Copilot requests. "Requested by" records the GitHub login from the canvas grant.
- Copilot is called the way Hub already calls it: a new `advise` subcommand in `packages/learning`, run by a Hub job with the credential passed in and the filtered environment `copilot.mjs` already uses, reusing its untrusted-input handling and a `--max-requests` limit. *(Builder-check call: Hub server never imports the SDK directly today.)*
- The job loads the build's source summary (and preview screenshot when one exists), runs `advise`, validates the JSON reply with zod, and stores it. Failures are stored with a plain reason the panel shows.
- Flag `REPLICA_ADVISOR_ENABLED`, off by default.

### Connect wizard (replaces the Copilot connection page's single form)

Three steps, one screen each, with a step indicator. Admin-only, as today.

1. **Choose how Hub reaches Copilot, then check setup.** Two choices, the first recommended:
   - **Use this machine's GitHub sign-in** (`REPLICA_COPILOT_AUTHENTICATION=ambient-cli`) — for a local or demo Hub. Checks that the GitHub CLI is signed in with Copilot access.
   - **Use a GitHub App** (`github-app-installation`) — for a shared team Hub. Lists app private key, installation ID, organization.
   Each setting shows present / missing, what it is, where to find it, and the exact line to add. Hub reads these at startup, so after a change the step says "Restart Hub, then check again" — no live reloading of server configuration. *(Builder-check call.)* The token mode (`environment-token`) is supported if already set but not offered.
2. **What Copilot can see and do.** Plain summary: it reads prototype source and previews to give advice; it never changes code; advice is stored in the Hub; review-comment learning stays as today. One confirmation checkbox.
3. **Connect and test.** Runs the existing authorization start/continue flow, then asks Copilot one fixed sample question and shows the answer. Done → back to the Hub, with a link to try the Advisor.

Disconnect stays on the same page as a plain section below the wizard once connected.

## Left to the builder

- Exact canvas toolbar placement and panel styling within Primer and the canvas tokens.
- What "source summary" means for a build (file list plus changed files, size-capped) and whether to include the screenshot on the first pass.
- Job queue wiring: reuse the learning job processor infrastructure or the simplest existing scheduler.
- Test layout per `docs/testing-and-review.md`: unit tests for prompt/reply parsing and wizard step logic, a DB test for the table, route tests for authorization.
- Storybook stories for the panel states (empty, running, ready, failed, not connected) and the three wizard steps.
