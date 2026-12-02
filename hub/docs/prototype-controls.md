# Prototype Options

The panel is named **Options** in the canvas and Hub. On Hub prototype pages, `O` opens or closes it when focus is not in an editable field, menu or dialog. Existing `controls.replica.json` files, schema fields, APIs, skill names and action names keep the `controls` name.

Ordinary prototypes declare bindings in `public/controls.replica.json`. For example, a text control can bind to an existing native field without adding a Replica import to the app. The Copilot plugin and hosted Build previews inject the shared engine and adapter; Build screenshots use the generated `browser.js`.

Hub owns this source in `client/utils/prototype-controls/`. It includes the definition schema, precompiled validator, engine, DOM binding safeguards, injected adapter and internal TypeScript types. There is no separate package or app-side React adapter. [Authoring guidance](../../starters/shared/.agents/skills/prototype-controls/references/authoring.md) owns the public JSON contract.

API value bindings with `initial: "app"` read the app's value on mount instead of writing the JSON default. Replica never saves these values in URLs or share links and ignores legacy overrides, including for inactive sets. Edits write through the app API. Reset all clears saved overrides first and writes the declared default; if a set is inactive, Replica writes its default when the set next mounts.

Run commands directly from `hub/` with its locked npm dependencies. `npm run controls:runtime:test` checks the engine, schema and bindings. `npm run controls:schema:check` checks the generated validator; schema edits require `npm run controls:schema:generate`.

AJV is a Hub development dependency. Generation bundles its two runtime helpers into the validator, so the Build action and retained-asset checks need no Controls dependency install. They use the committed source and generated validator directly.

`npm run controls:build` generates the minified screenshot adapter, Hub Controls bridge, hosted preview bridge and Storybook fixture. `npm run controls:assets:check` rebuilds in memory and fails if any committed bundle differs. `npm run extension:build` bundles the same source into the Copilot plugin; `npm run extension:assets:check` checks those assets. Commit generated assets with source changes. CI runs both freshness checks with locked dependencies; capture itself needs no compiler or Hub build tooling.
