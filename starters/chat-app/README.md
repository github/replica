# Chat app

A React, TypeScript and Vite app for prototyping Slack and Microsoft Teams apps. Each screen is a data file describing the workspace, messages and any modal or dialog. The app renders it in a Slack or Teams surface and lets people click through. It ships generic "Acme" examples with no product detail. Replace them with your own.

Choose `--starter chat-app` when creating a repository with Replica. See [prototype repository setup](https://github.com/github/replica/blob/main/processes/prototype-repository-setup.md) for installation.

The copied app includes [Replica setup and workflows](REPLICA.md) for canvas activation, Controls, optional product guidance and publishing. Follow the [app instructions](AGENTS.md) when editing code.

## Run it

Use an installed Node.js version matching `engines.node` in [package.json](package.json):

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. When you ask Copilot to create or modify a prototype, it can start the local preview without asking again. See the [local preview policy](REPLICA-AGENTS.md#implicit-user-authorization-for-routine-local-prototype-execution) for exceptions and separate approvals. In Copilot, complete the [canvas preflight](REPLICA.md#canvas-preflight) before preview startup. Show the requested route before ordinary UI edits and keep the preview on that route.

## Validate changes

```sh
npm run typecheck
npm test
npm run build
npm run format:check
```

Use `npm run format` to format authored code. The production build is written to `dist`.

[accessibility.json](accessibility.json) lists the starter routes that Replica's own CI scans for automated accessibility violations. Your prototype does not use it, and its workflow runs no accessibility scan.

## Scenes and routes

A scene lives in `src/data/scenes/<platform>/<id>.scene.ts` and opens at `/#/<platform>/<id>`, such as `/#/slack/welcome`. The start page, `/`, lists every scene. Unknown routes show a shared "This page isn't built in the prototype yet" page; set `notFoundPageConfig.feedbackUrl` in `src/app/not-found-page/index.tsx` to your team's feedback destination.

A scene has a `platform`, an `id`, a `title`, `chrome` for the workspace around it, `messages`, and optional `overlays` for modals or dialogs. See `src/data/scenes/model.ts` for every field, and the two `welcome.scene.ts` files for working examples. `actions` turns a button press into a move to another scene, an overlay, or a toast.

Message payloads use each platform's real format: Block Kit blocks for Slack and an Adaptive Card for Teams. That keeps a payload copied from production unchanged.

## Scenes you can start from

Copy the closest file in `src/data/scenes/<platform>/` and change it.

| Scene | Route | What it shows |
| --- | --- | --- |
| Slack `welcome` | `/#/slack/welcome` | An app message with a button that opens a modal. |
| Slack `ephemeral-reply` | `/#/slack/ephemeral-reply` | A slash command reply that only the sender sees. |
| Slack `rich-message` | `/#/slack/rich-message` | Headers, dividers, an image, fields, an overflow menu, formatted text and a table. |
| Slack `settings-modal` | `/#/slack/settings-modal` | A modal with every common input block. |
| Teams `welcome` | `/#/teams/welcome` | A card with a button that opens a dialog and one that shows a toast. |
| Teams `private-reply` | `/#/teams/private-reply` | A private bot reply with actions. |
| Teams `rich-card` | `/#/teams/rich-card` | Containers, columns, facts, images, markdown, an inline card and a show or hide section. |
| Teams `settings-card` | `/#/teams/settings-card` | A card with every common input. |
| Teams `task-dialog` | `/#/teams/task-dialog` | A card that opens a large dialog with a form. |

## What the renderers approximate

Surfaces approximate the products. Each scene's `approximations` lists what differs for that screen. Across scenes:

- The workspace rail, search bar and composer are decorative.
- Slack modals never check required fields, and entered values are not kept. Teams cards block Submit until required inputs are filled.
- Teams cards are drawn by the `adaptivecards` library with a Teams-like host config. `Action.Popover` is not supported: the card shows a "Not rendered" note and skips it. `Action.OpenUrl` never opens a page.
- Teams dialogs are a modal frame around a card, not the real task module.
- A scene is light unless `chrome.colorScheme` is `"dark"`.

## Agent skills

`.agents/skills/` holds two skills for this app. `prototype-chat-app` covers adding or changing a scene, wiring actions, and keeping Controls current, with payload limits in a reference. `capture-scene` covers review screenshots, which Hub's Build screenshots do not provide for individual scenes. `.agents/context/` holds repository and browser-validation facts.

## Using it in your own repository

Add your product's baseline screens as scene files in the repository that consumes this starter, copied from production payloads with `provenance` set, and list them in `public/controls.replica.json`. To match your product's look, change a surface's tokens and chrome (Slack: `src/platforms/slack/tokens.css`; Teams: the `--teams-*` variables in `src/platforms/teams/styles.module.css`, and `adaptive-card/host-config.ts` for cards) rather than editing scenes. Bundled Acme scenes can stay as examples or be deleted along with their Controls and `accessibility.json` entries.

## Controls

`public/controls.replica.json` adds a **Scene** selector to the Replica Controls panel. It binds to `window.sceneNavigation`, registered by `src/app/scene-navigation/`. Its options are static, so list every scene there. A test fails when the list and the scenes differ.

## Start page and guidance

Use `/#/<platform>/<id>` for a scene, or `/` for the scene list. `.prototype` holds the start page. See [start-page behavior](REPLICA.md#set-the-start-page).

Chat app includes shared skills and research templates, not approved product or design-system context. Use `/setup-skills` when requested authoring needs that context. Review and separately approve drafts before activation. See [product guidance and skills](REPLICA.md#product-guidance-and-skills).
