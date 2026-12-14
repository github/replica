# Chat app repository

This context describes the included example. Follow [app instructions](../../AGENTS.md), [shared Replica instructions](../../REPLICA-AGENTS.md) and the applicable local skills. It does not define a consuming team's product policy.

## Where UI lives

- Scenes are data files in `src/data/scenes/<platform>/<id>.scene.ts`, found by name, with types in `src/data/scenes/model.ts` and checks in `src/data/scenes/validate.ts`.
- Platform surfaces are in `src/platforms/slack/` and `src/platforms/teams/`. They draw the workspace, render payloads and own modal and dialog frames. Slack uses `@nkootstra/block-kit`; Teams uses `adaptivecards`. Slack styling comes from `tokens.css`.
- Routes use TanStack Router with hash history. `src/routes/home/` lists scenes, and `src/routes/scene/` shows one scene at `/#/<platform>/<id>` and holds its overlay and toast state.
- `src/app/scene-navigation/` registers `window.sceneNavigation`, which the Scene selector in `public/controls.replica.json` binds to.

Change a screen in its scene file. Follow the [prototype-chat-app skill](../skills/prototype-chat-app/SKILL.md).

## Commands

Use the declared Node.js runtime in [package.json](../../package.json). Run `npm ci`, then `npm run dev`, and use the printed URL.

Run `npm run check:starter` for formatting, type checking, tests and the build. `npm run format` writes formatting changes. The scene tests fail when a scene has an authoring mistake or when `public/controls.replica.json` lists different scenes.

## Constraints

Payloads stay in each platform's own format. Do not add Slack or Microsoft logos, fonts or other trademarked assets, and do not add a component library. Examples use the generic "Acme" workspace. Keep credentials and real customer data out of source; the app makes no requests to Slack or Teams.

The starter's `.prototype` start page is `/#/slack/welcome`. Builds follow the repository's existing publishing workflow; see `REPLICA-AGENTS.md`.
