# Interactions → Replica Storybook patterns

Each main interaction in the Copilot app follows a story in the Replica Storybook
(https://network101.github.io/replica/). Story links are `?path=/story/<id>`. Story ids were
checked against the published `index.json` on 2026-12-11.

| Interaction in this app | Storybook pattern (story id) | How this app follows it |
|---|---|---|
| Repository menu (top left) | Components/Repository Selector (`components-repository-selector--default`, `--collapsed`, `--long-name`) | Same trigger, truncated long names, collapsed form |
| Sidebar navigation | Hub/Features/Repository Navigation (`hub-features-repository-navigation--prototypes-selected`, `--collapsed`) | Selected item, collapse control at the bottom |
| Welcome page | Hub/Pages/Welcome (`hub-pages-welcome--introduction`) | Intro card grid |
| Create: brief + template | Components/Prototype Brief Composer (`components-prototype-brief-composer--compact`), Components/Template Picker (`components-template-picker--multiple`), Components/Template Card (`components-template-card--default`) | Composer with template choice |
| Prototype cards | Components/Prototype Card (`components-prototype-card--card`) | Equal-height cards; title clamps at two lines, detail line at one, with an ellipsis; full title on hover |
| Prototypes: manage (project, archive, delete) | Hub/Pages/Prototypes/Manage (`hub-pages-prototypes-manage--multiple`, `--empty`) | Active/Archived, grouped by project |
| Active / Archived, Inbox / Archived tabs | Components/Segmented Control (`components-segmented-control--text`) | Text segments |
| Every destructive confirmation | Components/Confirm Dialog (`components-confirm-dialog--default`, `--dark`); Hub/Features/Share Links/Item (`--delete-confirmation`) | `confirmDialog()` in `public/app.js`: question as title, optional line on what follows, Cancel focused first, red button naming the action, Escape/close/outside click cancel. Replaces `window.confirm()` everywhere |
| Revoke an agent token | Hub/Pages/Learnings/Settings/Agent connections (`hub-pages-learnings-agent-connections--revoke-confirmation`, `--revoked`) | "Revoke agent access?", says what does and doesn't change, "Revoke access", toast after |
| Find learnings | Hub/Pages/Learnings/Index (`hub-pages-learnings-index--run-confirmation`, `--failed-learning-run`, `--empty-status`, `--no-search-results`) | "Find learnings now?" consent dialog, "Confirm and run" (primary, not red); empty and no-match states |
| Accept / edit / reject a learning | Hub/Pages/Learnings/Detail (`hub-pages-learnings-detail--suggestion`, `--active`) | Suggested → Active / Rejected with sources |
| Analytics page | Hub/Pages/Repositories/Analytics (`hub-pages-repositories-analytics--local-outbound-disabled`, `--empty`) | Outbound delivery shown as off; events stay in Replica |
| Notifications | Hub/Pages/Inbox (`hub-pages-inbox--multiple`, `--empty`), Hub/Features/Conversation inbox | Inbox / Archived, empty state |
| Build status on a card | Components/Build State Label (`components-build-state-label--states`) | "Built" vs "not built yet" |
| Create PR | Prototype canvas/Publish changes dialog (`prototype-canvas-publish-changes-dialog--uncommitted-changes`, `--request-failed`) | Confirm, then progress, then result or error |
| Connect Copilot / Local agent | Prototype canvas/Hub connection dialog (`prototype-canvas-hub-connection-dialog--connect`, `--awaiting-approval`, `--connection-failed`), Hub/Pages/Security/Copilot (`hub-pages-security-copilot--connected`, `--refused`) | Guided connect with explicit failure states |
| Token / link copy fields | Components/Copyable Text Input (`components-copyable-text-input--default`, `--copied`, `--copy-failed`) | Copy with confirmation |
| Toasts after an action | Components/Toast (`components-toast--success`, `--information`) | Short status, `role="status"` |
| Inline errors and notices | Components/Alert (`components-alert--failure`, `--information`) | Banner with cause and next step |
| Empty lists | Components/Empty State (`components-empty-state--with-heading`, `--with-action`) | Heading and one line of guidance |
| Settings | Hub/Features/Settings Layout (`hub-features-settings-layout--member`), Hub/Pages/Settings/Appearance | Sectioned settings |
| Load failures | Hub/Pages/Route Feedback (`hub-pages-route-feedback--failure`, `--not-found`) | Says what failed and offers a retry |

When you add an interaction, find its story first and add a row here.
