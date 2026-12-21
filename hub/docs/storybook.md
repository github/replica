# Storybook

Storybook is the workbench for retained Hub and prototype canvas presentation. It runs independently of the API and does not restore removed product workflows.

From `hub/`, run `npm run storybook` and open <http://localhost:6006>. Build the static catalogue with `npm run storybook:build`.

The **Welcome** group shows the separate [local startup page](../../welcome/README.md#preview-in-storybook) that `npm start` opens. Its stories reuse the Welcome page in a separate frame with simulated actions. They are not examples of Hub's `/welcome` route.

## Interface layers

Stories follow `Pages -> Features -> Components`. Components are reusable interface elements, Features compose one responsibility, and Pages accept typed presentation data. Keep application requests, access checks, persistence, and external services out of stories.

Preserve the catalogue groups: `Components/Name`, `Prototype canvas/Name`, `Hub/Design/Name`, `Hub/Pages/Name`, and `Hub/Features/Name`. These organize the workbench without changing the production import direction.

Keep `stories.tsx` beside its implementation. Catalogue-only inventories live under `client/storybook/`. Use local state and isolated TypeScript fixtures from that directory; production code must not depend on story fixtures. The canonical synthetic personas remain `octocat`, `mona`, `github/prototype`, and `github/empty`.

For Hub pages, use a story's own state and callbacks to exercise actions such as paging, editing, and retrying. When a story uses a native form only to show a confirmation or other form state, prevent it from submitting to the Storybook host. Do not start a second API, replace global `fetch`, or share saved state across stories. Request and integration tests verify routing, authorization, and persistence.

Collection surfaces normally need Empty, Single, and Multiple stories. Add cases only for distinct product states such as loading, failure, permissions, draft protection, or recovery. Use the existing theme and viewport controls instead of duplicating light, dark, or narrow stories.

The top-level decorator uses `HubThemeProvider` for Primer React and Primitives. Canvas stories also use `CanvasThemeProvider`, so their components, base styles, and screenshot selection follow the canvas theme as they do in the packaged canvas. The Storybook interface and its built-in loading, no-preview, and error screens follow the same System, Light, or Dark toolbar choice. The toolbar choice overrides the theme that Hub saves in the browser for reviewers. Retained pages are presentation examples, not evidence that their old links or server actions are implemented.

## Route-to-story map

Start Storybook before opening these links. Each row points to an example of a distinct app screen. Look in the same story group for other states. Redirects and action-only URLs do not need stories.

| App route                                                                      | Storybook example                                                                                                                                                               |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`, signed out                                                                | [Sign-in](http://localhost:6006/?path=/story/hub-pages-home--default)                                                                                                           |
| `/`, `/repositories`, no readable repository                                   | [Empty workspace](http://localhost:6006/?path=/story/hub-pages-repositories--real-empty-workspace)                                                                              |
| `/signed-in/no-access`                                                         | [Account recovery](http://localhost:6006/?path=/story/hub-pages-security-no-repository-access--signed-in-account)                                                               |
| `/welcome`                                                                     | [Introduction](http://localhost:6006/?path=/story/hub-pages-welcome--introduction)                                                                                              |
| `/repositories/:repositoryId`                                                  | [Gallery](http://localhost:6006/?path=/story/hub-pages-repositories-show--real-index)                                                                                           |
| `/repositories/:repositoryId/new`                                              | [Create](http://localhost:6006/?path=/story/hub-pages-repositories-create--multiple)                                                                                            |
| `/repositories/:repositoryId/templates/:templateId`                            | [Template preview](http://localhost:6006/?path=/story/hub-pages-replica-browse--template)                                                                                       |
| `/repositories/:repositoryId/prototypes/manage`                                | [Edit prototype listings](http://localhost:6006/?path=/story/hub-pages-prototypes-manage--multiple)                                                                             |
| `/repositories/:repositoryId/prototypes/:prototypeId`                          | [Review conversation](http://localhost:6006/?path=/story/hub-pages-prototype-review--conversation)                                                                              |
| `/repositories/:repositoryId/prototypes/:prototypeId/builds`                   | [Build history](http://localhost:6006/?path=/story/hub-pages-builds-index--real-history)                                                                                        |
| `/repositories/:repositoryId/prototypes/:prototypeId/share-links`              | [Share links](http://localhost:6006/?path=/story/hub-pages-share-links--multiple)                                                                                               |
| `/repositories/:repositoryId/analytics`                                        | [Analytics](http://localhost:6006/?path=/story/hub-pages-repositories-analytics--configured)                                                                                    |
| `/repositories/:repositoryId/learnings`                                        | [Learnings](http://localhost:6006/?path=/story/hub-pages-learnings-index--default)                                                                                              |
| `/repositories/:repositoryId/learnings?learning=:learningId`                   | [Learning detail](http://localhost:6006/?path=/story/hub-pages-learnings-detail--suggestion)                                                                                    |
| `/repositories/:repositoryId/learnings/agents`                                 | [Agent connections](http://localhost:6006/?path=/story/hub-pages-learnings-agent-connections--connected-agents)                                                                 |
| `/repositories/:repositoryId/learnings/settings`                               | [Learning settings](http://localhost:6006/?path=/story/hub-pages-learnings-settings--defaults)                                                                                  |
| `/agents/approve/:authorizationId`                                             | [Agent approval](http://localhost:6006/?path=/story/hub-pages-learnings-agent-connections--approval-request)                                                                    |
| `/notifications`                                                               | [Inbox](http://localhost:6006/?path=/story/hub-pages-inbox--cached-refresh)                                                                                                     |
| `/canvas/connections`                                                          | [Canvas connections](http://localhost:6006/?path=/story/hub-pages-canvas-connection--connected)                                                                                 |
| `/settings`, Settings layout around a section                                  | [Settings layout](http://localhost:6006/?path=/story/hub-features-settings-layout--administrator)                                                                               |
| `/settings/appearance`                                                         | [Appearance](http://localhost:6006/?path=/story/hub-pages-settings-appearance--system)                                                                                          |
| `/settings/branches?repositoryId=:repositoryId`                                 | [Branch exclusions](http://localhost:6006/?path=/story/hub-pages-settings-branch-exclusions--configured)                                                                        |
| `/canvas/pair/:userCode`                                                       | [Approve a connection](http://localhost:6006/?path=/story/hub-pages-canvas-connection--approval)                                                                                |
| `/shared/:shareId`                                                             | [Shared Build](http://localhost:6006/?path=/story/hub-pages-shared-build--default)                                                                                              |
| `/admin-enrollment`                                                            | [Administrator enrollment](http://localhost:6006/?path=/story/hub-pages-security-administrator-enrollment--enrollment)                                                          |
| `/settings/administrators`                                                     | [Administrator roster](http://localhost:6006/?path=/story/hub-pages-security-hub-administrators--multiple)                                                                      |
| `/settings/administrators/:membershipId/:operation`                            | [Removal confirmation](http://localhost:6006/?path=/story/hub-pages-security-hub-administrator-confirmation--remove)                                                            |
| `/settings/administrators/confirm`                                             | [Administrator continuation](http://localhost:6006/?path=/story/hub-pages-security-fresh-authorization--continuing)                                                             |
| `/settings/copilot`                                                            | [Copilot connection](http://localhost:6006/?path=/story/hub-pages-security-copilot--connected)                                                                                  |
| `/settings/copilot/confirm`                                                    | [Copilot continuation](http://localhost:6006/?path=/story/hub-pages-security-fresh-authorization--copilot-connection-confirmation)                                              |
| `/settings/sessions`                                                           | [End all Hub sessions](http://localhost:6006/?path=/story/hub-pages-security-end-all-sessions--confirmation)                                                                    |
| `/settings/sessions/confirm`                                                   | [Session revocation continuation](http://localhost:6006/?path=/story/hub-pages-security-end-all-sessions--provider-verified)                                                    |
| `/settings/sharing`                                                            | [Public sharing](http://localhost:6006/?path=/story/hub-pages-security-public-sharing--disable-confirmation)                                                                    |
| `/settings/audit?scope=hub`, `/settings/audit?scope=repository&repositoryId=…` | [Hub audit](http://localhost:6006/?path=/story/hub-pages-security-audit--multiple), [repository audit](http://localhost:6006/?path=/story/hub-pages-security-audit--repository) |
| `/settings/github/setup`                                                       | [Guided GitHub App setup](http://localhost:6006/?path=/story/hub-pages-github-setup-setup--configured)                                                                          |
| Unknown route                                                                  | [Not found](http://localhost:6006/?path=/story/hub-pages-route-feedback--not-found)                                                                                             |

Use guided GitHub App setup in the app.

## Component usage

### Coverage through parent stories

These surfaces use their existing parent stories instead of duplicating the same presentation in a standalone group.

| Surface                                   | Retained coverage                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copilot-app-continuation` and its dialog | **Hub / Pages / Repositories / Create / Submitted**, **Hub / Pages / Replica Browse / Template Handoff**, and **Hub / Pages / Prototype Review / Branch Handoff** show the continuation in each user flow.                                                                                                                                                                                                                  |
| `copyable-code-block`                     | **Hub / Pages / Learnings / Settings / Agent connections / Connected Agents** shows the generated connection command. Clipboard success and failure are covered by the component tests.                                                                                                                                                                                                                                     |
| `prototype-hub-approval`                  | **Prototype canvas / Hub connection dialog / Awaiting Approval** and **Browser Unavailable** show the browser link and copy fallback.                                                                                                                                                                                                                                                                                       |
| `prototype-branch-publication`            | **Prototype canvas / Hub panel / Unpublished**, **Pushing**, and **Workflow Running** show publication progress in its sidebar.                                                                                                                                                                                                                                                                                             |
| `mention-text`                            | **Hub / Features / Review / Thread Message / Managed User Mention** renders the shared mention presentation.                                                                                                                                                                                                                                                                                                                |
| `build-controls`                          | **Hub / Features / Prototype Preview / With Controls**, **Minimized Controls**, and **Missing Controls Runtime** cover the panel and recovery; **Hub / Pages / Replica Browse / Template Controls** covers template use.                                                                                                                                                                                                    |
| `preview-unavailable`                     | **Hub / Pages / Prototype Review / Preview Hosting Unavailable** and **Hub / Pages / Replica Browse / Template Screenshot Fallback** show the supported fallbacks.                                                                                                                                                                                                                                                          |
| `prototype-canvas-improvement-notes`      | This adapter loads private local notes and exchanges iframe messages. Its presentation is covered by **Components / Prototype canvas / Improvement threads / Active Notes**, **Blocked Notes**, **Copilot Answer**, **Author Identity Unavailable**, **Saved Route Unavailable**, and **No Pending Requests**. Bridge, storage, composer, and navigation behavior stay in the canvas integration tests rather than a story that replaces those services. |
| `template-catalog`                        | **Hub / Pages / Repositories / Create / Template Picker Open**, **Single**, and **Empty** cover template selection and availability in its create flow.                                                                                                                                                                                                                                                                     |

### Component usage report

The **Used in** panel analyzes production TypeScript JSX consumers under `client/` and follows them to pages and application surfaces. Counts represent source locations, not runtime instances. It excludes stories, fixtures, test support, and tests. Missing metadata and unused components have distinct empty states.

The Storybook-only Vite plugin updates the report without reloading the preview. The production app does not load the analyzer or usage panel. GitHub source links target `main` and may differ from this rebuild branch.

## Template fixtures

Retain the authored HTML and PNG fixtures under `.storybook/preview-fixtures/templates/`. Their TypeScript and CSS sources now live in `.storybook/template-sources/`; they are not backend seed data. The Default fixture uses the starter's home page.

Regeneration uses `node script/build-template-story-fixtures.mjs` and requires the build action's installed Playwright dependency and `/usr/bin/chromium`. Follow the root browser workflow for interactive inspection; the existing reproducible fixture generator keeps its configured driver.

## Learnings fixtures

The Learnings stories share one made-up scenario: `github/prototype` holds prototypes for Clover House, a pet boarding business. Keep new Learnings stories in this scenario so screenshots look consistent. The data lives in `client/storybook/fixtures/learnings.ts`.

The before and after images in `.storybook/preview-fixtures/clover-house/` are screenshots of a local Clover House prototype at two commits. They are plain PNG files with no generator. Capture a new pair from a prototype if a story needs a different change.

## UI changes and pull request evidence

Hub and canvas UI changes are complete only when their Storybook coverage and PR screenshots match the final change, including changes through shared styles, copy, or fixtures.

1. Compare the PR with its base and identify every affected presentation surface, including indirectly changed stories.
2. Update or add colocated stories for meaningful new states. Reuse production presentation and isolated fixtures rather than implementing a second application.
3. Remove stories for deleted or replaced UI, unreachable states, and duplicates with equivalent props and interactions. Remove orphaned story-only fixtures, but preserve distinct supported fallback and permission states.
4. Render every added or changed story from the final code, reach its intended state, and inspect the result before capturing it. Follow the root browser workflow. An unintended blank, loading, or error screen is a blocker, not evidence.
5. Use the `github-pr-media` skill to upload screenshots as GitHub attachments and embed every affected story in a final `## Storybook screenshots` PR section. Label each image with its full story title/name, theme, and viewport. Use collapsible groups for large sets rather than representative samples.

   For small UI changes, annotate PR screenshots with a labeled arrow pointing to the changed element. Use the click ripple's purple (`#580A82`) for the label, arrowhead, and 2 px line. Use white 14 px medium-weight text (500) and no outline. Fit the label to the text with 8 px padding on each side and balanced vertical padding. Place it clear of the UI under review.

   Leave the label at a right angle to its edge. Use only horizontal and vertical segments, with as few turns as possible. Round turns with a 10 px radius, reducing it only when space is tight. Leave a straight final segment and align the arrowhead with it so it points up, right, down, or left. Move the label if the connector covers nearby UI.

   Keep the original capture and add **Annotated** to the image caption so reviewers can distinguish the callout from the product UI.

   Create an annotated copy with `annotateScreenshot`. Run this from `hub/` after installing Chromium with `npx --no-install playwright install chromium`. Set the label position and target bounds in pixels from the top-left of the source image. The helper measures the label and routes the connector to the target's outside edge with at most one turn.

   ```sh
   node --input-type=module <<'NODE'
   import { annotateScreenshot } from "./script/annotate-screenshot/index.ts"

   await annotateScreenshot({
     sourcePath: ".local/flow-evidence/run-RUN/JOURNEY/media/changed.png",
     outputPath: ".local/flow-evidence/run-RUN/JOURNEY/media/changed-annotated.png",
     label: "Options open",
     labelPosition: { x: 1005, y: 116 },
     target: { x: 908, y: 62, width: 120, height: 32 },
   })
   NODE
   ```

6. Refresh screenshots after UI revisions and reconcile coverage, removed stories, and image captions before requesting review. Name every missing story and its rendering or upload blocker, and report the evidence as incomplete.

Deleted stories need no after screenshot; explain removed UI in the PR. Omit the screenshot section when no story presentation changes. A successful Storybook build does not prove state coverage or screenshot completeness.
