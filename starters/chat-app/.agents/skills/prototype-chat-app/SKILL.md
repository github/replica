---
name: prototype-chat-app
description: "Prototype or change a Slack or Microsoft Teams app screen in this repository: add, clone or edit a scene, change a Block Kit or Adaptive Card payload, wire a button to another scene, modal, dialog or toast, and keep Controls up to date. Use for any request about a message, modal, dialog or card in the chat app. Do not use for the platform surface chrome or its tokens, other starters, Git or publishing, or for screenshots only (use capture-scene)."
---

# Prototype a chat app screen

A screen is a scene: one data file that holds the workspace around it, its messages, and any modal or dialog. Change a screen by editing its scene file. Do not edit a platform surface to change one screen. Paths below are relative to this app.

## 1. Choose the platform

Use the platform the user names. If they name none, ask. A Slack scene uses Block Kit; a Teams scene uses an Adaptive Card. Do not convert one format into the other, because the two products differ in more than markup. When the user supplies a production payload, copy it unchanged.

## 2. Find the closest scene

Read the "Scenes you can start from" list in the [README](../../../README.md#scenes-you-can-start-from), then open the nearest file in `src/data/scenes/<platform>/`. Prefer, in this order:

1. Edit the scene in place when the request changes an existing screen.
2. Extend an existing settings or form scene when the request adds a setting. Keep its layout, labels and patterns rather than redesigning it.
3. Clone the closest scene when the request is a new screen.

## 3. Clone a scene

1. Copy the file to `src/data/scenes/<platform>/<id>.scene.ts`. The id is lowercase and hyphenated and unique within its platform. The registry finds the file by name, so nothing else registers it.
2. Change `id`, `title` and `description`. The route is `/#/<platform>/<id>`, and the surface uses `title` as the page heading.
3. Keep `export default defineScene({...})`. `src/data/scenes/model.ts` lists every field.
4. Set `provenance` when payloads were copied from production, for example `"app/slack/messages/welcome.ts at 1a2b3c4"`. Leave it out for invented content.
5. Set `approximations` to a list of plain sentences naming what does not match the product. Start from the closest scene's list and keep each entry that still applies. Reviewers read this list.
6. Use generic names and data unless the user supplies real ones. Never add a logo or a trademarked asset.

## 4. Edit the payload

- Slack: `messages[].blocks` holds Block Kit blocks. `text` is shown only when there are no blocks. A modal is a view under `overlays`, with `type: "modal"`, `title`, `blocks`, and optional `submit` and `close`.
- Teams: `messages[].card` holds an Adaptive Card, `version` `"1.5"` in the existing scenes. A dialog is `overlays[key] = { title, width, card }`, with `width` `"small"`, `"medium"` or `"large"`. Message `text` supports `**bold**`, `` `code` `` and `<at>Name</at>`.
- Give every interactive element a stable id: `action_id` on Slack elements, `id` on Teams actions. Without one the click cannot reach `actions`.
- Stay inside the platform's limits. See [platform limits](references/platform-limits.md). The renderers do not enforce them, so a payload can look right here and fail in the product.
- A payload the renderer cannot draw shows an error in place of that block or card. Fix it from the message shown.

## 5. Wire actions

`actions` maps an id to what happens next. Anything not listed stays visible but does nothing.

| Action | Effect |
| --- | --- |
| `{ goTo: "<scene id>" }` | Opens another scene on the same platform. The id must exist. |
| `{ open: "<overlay key>" }` | Opens a modal or dialog from `overlays`. |
| `{ close: true }` | Closes the open modal or dialog. |
| `{ toast: "Task created" }` | Closes any overlay and shows a short confirmation. |

The Slack modal's submit button reports the id `submit`. Its close button, the backdrop and Escape only close the modal. In Teams, a dialog's buttons use the card's action `id`. Set `initialOverlay` to an overlay key to open that overlay when the scene loads.

Wire the whole flow the user asked for: the entry point, each step, and the way back or out.

## 6. Update Controls and accessibility

- Add, rename or remove the scene's entry in `public/controls.replica.json`, in the scene selector's `options`. The label is `Slack: <title>` or `Microsoft Teams: <title>`, and the order matches the sorted scene file paths. The scene test fails when the list is out of date.
- Add or update the route in `accessibility.json` as `{ "path": "/#/<platform>/<id>", "heading": "<title>" }`, keeping the list sorted. The heading must equal `title`. Only Replica's own CI reads this file.
- To change the entry page, edit `startPage` in `.prototype`.

## 7. Verify

1. Run `npm run dev`, then open `/#/<platform>/<id>` in the browser canvas. Follow the [shared browser workflow](../browser-canvas-validation/WORKFLOW.md).
2. Click each wired element. Check the toast, the scene change and the modal or dialog, including Escape and the close button.
3. When the change adds content, check a long text and a narrow width.
4. Run `npm run format`, then `npm run check:starter`.

Use [capture-scene](../capture-scene/SKILL.md) for review screenshots.

## What each renderer supports

| Area | Slack (`@nkootstra/block-kit`) | Teams (`adaptivecards`, Teams-like host config) |
| --- | --- | --- |
| Payload | Block Kit blocks, including rich_text, table and input | Adaptive Card up to schema 1.6 in the library. Teams clients document 1.5, so use `"1.5"` |
| Unknown content | An unknown block type renders its name with the title "Not rendered yet" | An unknown element or action is skipped. A "Not rendered:" note lists it below the card, and the rest of the card renders |
| `Action.Popover` | Not applicable | Not supported. It shows a "Not rendered" note |
| Invalid payload | The affected block shows an error with its index | The card is replaced by "This card could not be rendered" and a list of problems |
| Buttons and menus | Report `action_id`, then `actions` decides | `Action.Submit`, `Action.Execute`, `Action.OpenUrl` and `Action.ToggleVisibility` report their `id`. `Action.OpenUrl` never opens a page. `Action.ShowCard` opens inline |
| Forms | Inputs work, but submitting never checks required fields and entered values are not kept | Required inputs block Submit until filled. A button with `associatedInputs: "none"` skips that check. Values are not kept |
| Modal or dialog | Title, `submit`, `close` and blocks only. Other view fields are ignored | Title, width and card only. It is not the real task module and has no loading state |
| Private message | `ephemeral: true` adds an "Only visible to you" line | Same flag, with a neutral treatment that Teams does not use |
| Card width | Not applicable | 520 px maximum. `msteams: { width: "Full" }` removes the limit |
| Markdown in cards | Not applicable | Paragraphs, lists, bold, italic, code and http(s) links. Other markdown is plain text |
| Dark mode | `chrome.colorScheme: "dark"` | Same field. Without it a scene is light, whatever the browser prefers |
| Chrome | Workspace rail, search bar and composer are decorative | App rail, search box and composer are decorative |

The platform surfaces approximate the products. Say so in `approximations` instead of changing a scene to hide a gap.
