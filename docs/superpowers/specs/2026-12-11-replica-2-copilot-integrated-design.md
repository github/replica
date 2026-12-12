# Replica 2.0: Copilot inside Replica

Supersedes `2026-12-11-copilot-session-page-amendment.md`.
Replaces section 1 ("Start page") of `2026-12-11-copilot-start-memory-graph-design.md`. Sections 2–4 of that spec (memory, graph, patterns) are unchanged; they now appear inside the session thread.
Extends `2026-12-11-copilot-advisor-design.md`, whose Settings → Copilot wizard this spec amends.

## Why

Today a person writes a brief on a template page, presses submit and leaves Replica. `createPrototypeSubmission` builds a `ghapp://session/new` link, the "Continue in Copilot app" dialog asks them to open the GitHub Copilot app, and the work continues on their own machine with the `replica-prototype` plugin and canvas.

Daniel's direction (2026-12-11):
- "Serve this inside of the Replica app … so there is no noticeable hand-off."
- "Keeping the same functionality as Replica … the core harness functionality of Replica remains." Add a Customize section where teams set skills, hooks and guardrails for their environment.
- "Make sure it is using all of the chrome, application navigation and other experiences from Replica, but when you connect your Copilot a local or a cloud agent is offered, and the cloud agent is streamlined."

The proof of concept at `replica.agentsandhumans.ai/copilot/` (`~/copilot-poc`) shows the interaction. This spec puts it inside the existing Hub routes and components. It does not add a second shell.

## Principles

- **One chrome.** The repository navigation, the settings layout, the account menu and every existing page stay as they are. There is no separate `/copilot` page.
- **The page becomes the session.** The template page is where a person already writes a brief. Sending it turns that same page into the session.
- **Cloud first, local kept.** The cloud agent needs nothing installed. The local agent is today's path, and it stays fully supported.
- **The harness stays intact.** Nothing is removed, renamed or rerouted: templates, preview and bridge, Builds, share links, review, learnings, controls, settings and the Copilot app hand-off all remain. Additions only, and all of them sit behind `REPLICA_ADVISOR_ENABLED`.

## 1. Chrome and routes

Everything renders inside the `routes/workspace` and `routes/workspace-content` layouts, so the repository navigation is already present on every new screen. That navigation includes the repository switcher, Create, Prototypes, Notifications, Feedback, Collapse sidebar and the account menu.

| Need | Where it lives | New or existing |
|---|---|---|
| Write a brief | `/repositories/:repositoryId/templates/:templateId` (`routes/product-browse`) | existing |
| The session | `/repositories/:repositoryId/templates/:templateId/sessions/:sessionId`, served by the same route module | one new child route |
| Find your sessions later | Prototypes, as a **Drafts** filter on the existing index | additive filter |
| Connect Copilot | Settings → Copilot (`routes/settings-copilot`, settings layout) | existing page, amended |
| Customize | `/repositories/:repositoryId/customize`, plus a **Customize** item in the repository navigation after Learnings | new route |

When the flag is off, the child route and Customize return the not-found route, the Drafts filter and the Customize item don't render, and the template page behaves exactly as upstream.

## 2. The template page becomes the session

The template page already has what the session needs: the `PrototypeBriefComposer` (variant `branch`), the preview in a browser frame, and the title bar with branch, theme and close. The session reuses all of it.

**Template mode** (today, unchanged): the preview fills the page and the composer floats at the bottom.

**Session mode** starts when a person with a connected **cloud** agent sends a brief:
1. The client creates a session (`POST …/copilot/sessions`) and replaces the URL with the `sessions/:sessionId` child route. Back returns to template mode.
2. The layout changes in place, without a navigation flash:
   - A Copilot panel opens on the left (360 px; under 900 px it becomes a sheet with a **Preview** toggle).
   - The preview stays mounted on the right, so its iframe, bridge and `previewReady` state are never torn down.
   - The composer moves from the bottom of the page into the foot of the panel. It is the same `PrototypeBriefComposer` instance.
3. The thread shows the brief, then the message parts below.

When the person has the **local** agent, or no agent yet, submitting behaves as today: `useCopilotHandoff` and `createPrototypeSubmission` produce the "Continue in Copilot app" dialog. With the flag on, that dialog is labelled **Open in Copilot app** and is offered only for the local agent. A person with the cloud agent can still reach it from the composer's overflow menu (**Open in Copilot app instead**), so nobody loses today's path.

The title bar gains, in order:
- the branch chip, `copilot/<session-id-8>` once a build starts
- a **Changes** tab beside **Preview**, once the branch has commits
- **Build it**, which becomes **Create PR** once the branch has commits and **View PR** once a pull request exists

Existing buttons keep their places.

## 3. Thread: message parts

The thread follows the chatcn "message-parts" pattern, built natively in Hub with React, Primer and `--hub-*` tokens. No new UI library is added.

- **Text part.** User text sits right-aligned in a subtle bubble. Copilot text is plain typed prose with no card around it. It goes through `copilotMarkdown`, which renders React elements and never uses `dangerouslySetInnerHTML`.
- **Tool part.** One row per step the agent takes:
  - The row shows a status glyph, a title, a monospace detail, a status label and a chevron.
  - The status label reads `Running`, then counts live seconds, then settles to the final duration (`454 ms`, `8.5 s`).
  - The row expands to show its output.
  - Consecutive tool parts group under one collapsible **Steps** row.
- **Thinking part.** "Thinking" appears only if nothing else has arrived after 300 ms, and once shown it stays for at least 400 ms so it never flickers.
- **Caret.** A square caret follows streaming text and blinks after 600 ms of idle.
- **Plan part.** The plan is typed text, not a card: what it will build, what it won't touch, and the product points. Above it is one collapsed line, `Used <n> team memories · read with <lenses>`, which opens to `MemoryCard`s.
  - There is no Delegation card and no **Check the plan again** button.
  - If the brief is unclear, the plan says what is missing and **Build it** stays disabled with that reason.
  - A reply in the thread re-runs the brief check over the conversation and updates the plan.

The steps shown for a brief are: Apply team setup, then each before-brief hook, then Read team memories, then Check the brief.
The steps shown for a build are: Create branch, then the agent's own steps as the cloud session reports them, then each after-build hook.

## 4. Preview, Changes and Create PR

- **Preview.** The preview is the existing `ReplicaBrowsePage` preview and controls bridge. A cloud build pushes to `copilot/<session-id-8>`. Replica's existing build pipeline builds that branch as it builds any branch, and the preview reloads onto the new build when it is ready. There is no second preview mechanism.
- **Changes.** The Changes tab is a unified diff of the default branch against the session branch, with a `+a −d` count per file. A file GitHub won't diff shows "Too large to show here".
- **Create PR.** This opens a draft pull request from the session branch, as the person. Once the PR exists the button reads **View PR**, and the session links to the prototype record Hub creates for the branch.

## 5. Connect Copilot: cloud or local agent

Settings → Copilot keeps its current structure: the Hub connection wizard (Set up, Review, Connect) for administrators, then the connected summary. Under it, every member now sees a new section, **Your agent**, with two choices. These are per-person settings; they are not a second Hub connection.

### Copy

> **How should Copilot build your prototypes?**
>
> **Cloud agent** · Recommended
> Copilot works on a branch in GitHub and Replica shows the preview here. Nothing to install.
> [Use the cloud agent]
>
> **Local agent**
> Copilot works on your computer in the GitHub Copilot app, with the Replica canvas. For people who want to run the prototype themselves.
> [Set up the local agent]

The composer's first send without an agent opens the same choice as a dialog, so nobody has to find Settings first.

### Cloud agent, streamlined

The cloud path has three screens:
1. **Signed in as @login** — the person's existing Hub GitHub sign-in. Nothing new is asked here.
2. **Check Copilot** — Hub checks the person's Copilot seat and whether Copilot cloud agent is allowed for the repository. Both checks are automatic; the screen shows progress, then a tick.
3. **Choose repository** — defaults to the repository the person came from and lists repositories where the Hub's GitHub App is installed and the person has write access. Then **Done**: "Copilot cloud agent is ready. Write a brief on any template to start."

The cloud path asks for: the choice, and a repository.
It never asks for:
- a download or install of any kind (Copilot app, CLI, plugin, Node, npm)
- a token, PAT, key or environment value
- a local folder, dev server, port or terminal command
- a plugin marketplace step or **Customize → Installed** toggle

| State | When | Copy | Next step |
|---|---|---|---|
| No Copilot seat | GitHub reports no seat for the person | "Your GitHub account doesn't have Copilot. Ask your organization owner for a Copilot seat, then check again." | **Check again**; **Use the local agent** stays available |
| Cloud agent blocked by policy | The organization's Copilot policy disables cloud agent for this repository | "Your organization doesn't allow Copilot cloud agent in github/<repo>. An organization owner can turn it on in Copilot policies." | **Choose another repository** or **Use the local agent** |
| No repository access | The person lacks write access, or the Hub's GitHub App isn't installed on the repository | "You need write access to github/<repo>, and Replica's GitHub App must be installed on it." | **Choose another repository** |
| Hub not connected | An administrator hasn't finished the Hub connection | Members see "An administrator needs to connect Copilot to this Hub first." Administrators see the existing wizard above. | Link to the wizard (administrators only) |
| Copilot unreachable | The check times out or GitHub errors | "Replica couldn't reach Copilot. Try again in a minute." | **Try again** |

Every refusal keeps the choice visible. The person is never stranded on an error with no next step.

### Local agent

This is today's path, shown as a checklist that Hub cannot fully verify:
1. Download the GitHub Copilot app.
2. Sign in with `gh auth`.
3. Add the repository under Projects.
4. Install the plugin:
   ```
   copilot plugin marketplace add github/replica
   copilot plugin install replica-prototype@replica
   ```
5. Enable `replica-prototype` and its canvas under **Customize → Installed**.
6. Start a session, then open **+ → Canvas → Replica prototype**.

The checklist ends with "Briefs you send will open in the Copilot app." From then on, sending a brief uses the existing hand-off (`authorizeCopilotHandoff`, `createPrototypeSubmission`, the "Open in Copilot app" dialog). Canvas pairing (`canvas/pair/:userCode`) still connects the local canvas to the Hub as it does today.

### Switching agents

A person can switch between cloud and local at any time on Settings → Copilot. Existing sessions keep the agent they started with.

## 6. Customize

### Where it lives

Customize gets its own repository page, `/repositories/:repositoryId/customize`, reached from a **Customize** item in the repository navigation. It does not go under Settings → Copilot. The reasons:
- **Settings are Hub-wide.** The settings layout (`settingsPageRoutes`) holds Hub-wide concerns: appearance, administrators, sharing, the Copilot connection and sessions. Customize differs from repository to repository: a design system, a sample-data rule, a test hook. Putting it under Settings would need a repository picker inside a Hub page.
- **There is a precedent.** Repository-scoped settings already live beside the repository's pages: `learnings/settings` and `analytics`. Customize follows that pattern.
- **Everyone should see it.** Every member needs to see the rules their briefs are held to. Only administrators edit them. A navigation item makes the rules visible to everyone.

### What it holds

Customize holds four lists, each a tab:
- **Guardrails** (rules the agent must follow). Defaults:
  - Design system only (Primer)
  - Accessible by default (WCAG 2.2 AA)
  - Sample data only
  - Never touch main
- **Skills** (slash commands the agent may use). Defaults:
  - `/prototype-controls`
  - `/variations`
  - `/content-pass` (off)
- **Hooks** (steps run at a point in the session: before the brief, after a build, or before a PR). Defaults:
  - Load team decisions (before the brief)
  - Accessibility check (after a build)
  - Attach screenshots (before a PR, off)
- **Environment** (non-secret values the agent sees). Defaults:
  - `DESIGN_SYSTEM=primer-react@37`
  - `NODE_VERSION=24`
  - `PREVIEW=cloud`

### Ownership and validation

- **Ownership.** Customize belongs to the repository. Anyone with read access can see it. Only people with admin permission on the repository, or Hub administrators, can edit it. Every change is audited with the actor's `github:<login>`.
- **Limits.**
  - At most 40 items per repository.
  - Names are up to 60 characters and text up to 600.
  - Environment names match `^[A-Z][A-Z0-9_]{1,40}$`.
  - Duplicate names within a list are refused.
- **Secrets are refused.** An environment name matching `KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|PRIVATE` (case-insensitive) is refused with: "This looks like a secret. Secrets stay in Hub settings, never in Customize, because Customize is shown to everyone on the repository." Secrets stay in Hub configuration, the same place Hub's own credentials live today.
- **How it is applied.** Every brief check and every build prompt is prefixed with the enabled guardrails, skills, hooks and environment, at most 1,500 characters in total. The prefix is passed through the learning package's untrusted-input handling. Hooks also appear as their own tool rows (§3), so people can see them run.

## 7. Motion

Motion follows the proof of concept's timings, with anime.js (`animejs@^4.5.0`, client only). It animates only `transform` and `opacity`, and does nothing when `prefers-reduced-motion` is set.

- **Template to session.** A FLIP of the composer and preview, 320 ms `outExpo`. The panel slides in from 28 px.
- **Tool rows.** Rows enter at 280 ms `outCubic`, rising 10 px. Expanding a row is a CSS `grid-template-rows` transition.
- **Plan.** Plan lines stagger 35 ms and memories stagger 50 ms.
- **Changes.** File headers stagger 80 ms; only the first 40 diff rows animate.
- **Buttons.** Press scales to 0.94 on a spring (stiffness 260, damping 22).

## Out of scope

- Hosting a local agent in the cloud. Cloud means Copilot cloud agent, and nothing else.
- Customize editing from the Copilot app. The local agent receives the same prefix through the hand-off prompt, but editing happens only in Hub.
- Per-person Customize overrides.

## Risks and open questions

- **Identity for the cloud agent.** It must act as the person, because seats and pull request authorship are per person. Hub signs people in with GitHub, but whether that sign-in's user token carries the scope Copilot cloud agent needs is unverified. Plan 2's spike settles it. If the scope is missing, the cloud path adds one GitHub consent screen in place of "Signed in as @login". It still never asks for a token by hand.
- **Hubs that don't sign in with GitHub.** Hub also supports Entra and local sign-in. Those people need one **Continue with GitHub** step before the Copilot check, because the cloud agent acts as a GitHub user.
- **Cloud session events.** Which events name the branch and any pull request is unverified. The same spike covers it. If they don't name the branch, Hub chooses it (`copilot/<session-id-8>`) and passes it in.
- **Cost and limits.** Cloud agent runs count against the person's Copilot usage. The existing cap of 20 asks per repository per hour covers brief checks; whether builds need their own cap is for Daniel to decide.
