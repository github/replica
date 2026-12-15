# Working on Chat app

Read the [shared Replica instructions](REPLICA-AGENTS.md) before prototype work. They own task scope, component preflight, canvas setup, publishing and browser validation. This file owns Chat app's conventions.

## App and commands

Chat app uses React, TypeScript, Vite and TanStack Router with hash-based routes. It shows one scene at a time inside a Slack or Microsoft Teams surface. It has no component library.

Use an installed Node.js version matching `engines.node` in [package.json](package.json):

```sh
npm ci
npm run dev
```

Run `npm run check:starter` for formatting, type checking, app tests and the build. Use the individual commands while iterating. Format authored code with `npm run format`: double quotes, no semicolons and trailing commas.

## Scenes

A scene is one screen of a chat app: the workspace around it, the messages, and any modal or dialog it can open. Each scene is a data file, `src/data/scenes/<platform>/<id>.scene.ts`, with a default export from `defineScene`. The registry finds these files by name, so adding one needs no other edit. Its route is `/#/<platform>/<id>`.

- Change what a screen says or does by editing its scene file. Do not edit a platform surface to change one screen.
- To add a screen, copy the closest scene file and change it. Keep ids lowercase and hyphenated.
- Keep payloads in the platform's own format, such as Block Kit blocks for Slack and an Adaptive Card for Teams. Copy production payloads without reshaping them, and set `provenance` to their source file and commit.
- Set `approximations` when part of a scene does not match the product. Reviewers read it.
- `actions` is keyed by Slack `action_id` or Teams action `id`. It can go to another scene on the same platform, open or close an overlay, or show a toast. Elements that are not listed stay visible but do nothing.

`public/controls.replica.json` lists every scene in its scene selector. When you add, rename or remove a scene, update that list. The scene tests fail if it is out of date. The selector binds to `window.sceneNavigation`, which `src/app/scene-navigation/` registers at startup. Keep that object stable.

## Skills and context

Use the local skills for scene work. `.agents/skills/prototype-chat-app/` covers adding or changing a scene, wiring `actions`, Controls, accessibility routes and verification, with payload limits in its `references/`. `.agents/skills/capture-scene/` covers per-scene review screenshots. `.agents/context/` has repository and browser-validation facts. The [README](README.md#scenes-you-can-start-from) lists the scenes to start from, the renderer approximations (including that Teams `Action.Popover` is not rendered) and how a consuming repository adds its own scenes and restyles a surface through tokens.

## Platform surfaces

`src/platforms/slack/` and `src/platforms/teams/` draw the workspace, render payloads and own modal or dialog frames. They receive a scene through the props in `src/platforms/types.ts` and report interaction with `onAction`. Each surface keeps the scene's `title` as a heading, so the route has an accessible name.

Surfaces use neutral, tokenized styles and no Slack or Microsoft logos or other trademarked assets. Slack loads its Lato font from `@fontsource/lato`, and Teams uses the system font stack. A repository that needs the exact look adds it by changing a surface's tokens and chrome, not by editing scenes.

## Code

Prefer existing patterns, precise TypeScript types, explicit errors and tests beside the behavior they exercise. Route modules own loading and navigation. Route adapters pass typed props to presentation pages, which should not import the router. Place components in kebab-case directories with `index.tsx` and colocated `types.ts` and styles as needed. Use `@app/`, `@routes/`, `@data/` and `@platforms/` across top-level areas and relative imports within a route or component.

Read the [app guide](README.md) for routing. A new scene needs a test only for behavior that is not already covered by the scene registry tests.

## Product guidance

Chat app includes research templates, not approved product or design-system facts. When authoring work needs missing context, offer `/setup-skills`. Concrete requested changes still proceed without it; see the `product-design` skill. Review and separately approve drafts before activation. No guidance setup is needed just to inspect the included app.
