---
name: capture-scene
description: "Capture review screenshots of one chat app scene, with its modal or dialog, in light and dark and at a narrow width, using the browser canvas. Use when asked for screenshots, visual evidence or a review image of a Slack or Teams scene. Do not use to change a scene (use prototype-chat-app), for the Hub Build screenshots, or to publish."
---

# Capture a scene

Hub's Build screenshots capture the start page, and any templates a prototype declares, at fixed viewports: 1440 by 900 and 390 by 844, each with the browser in light and dark. This app does not declare templates, and its scenes ignore the browser's color preference, so its dark images match the light ones. A reviewer who needs another scene, a modal or a dialog needs a per-scene screenshot attached by hand. This skill produces those. It adds no tooling.

Use the browser canvas first and follow the [shared browser workflow](../browser-canvas-validation/WORKFLOW.md): discover its actions, address the open panel by its `instanceId`, and read fresh structure after each change. Keep the normal preview open.

## Pages to capture

- The start page: `/` shows the scene list, and `.prototype` `startPage` names the page Hub captures for a Build. This is `/#/slack/welcome` in the starter.
- One scene: `/#/<platform>/<id>`, such as `/#/teams/rich-card`. Use the exact URL that `npm run dev` prints, plus the hash route. Check the page serves this app before capturing.

## Steps

1. Start the app with `npm run dev` unless it already runs, and open the scene's route.
2. Wait for the scene heading. Each surface keeps the scene `title` as a heading, so its name is the page's accessible name.
3. Capture the desktop view at about 1440 by 900.
4. Resize to 390 by 844 and capture again. Check that the sidebar, message and modal still read, and that nothing is cut off.
5. Capture the dark view. A scene is light unless its `chrome.colorScheme` is `"dark"`, because the surfaces ignore the browser's color preference. To capture dark, set `colorScheme: "dark"` for the capture and set it back afterwards, or add a separate scene when the dark view should ship. Do not leave a temporary change in the scene.
6. Capture each state the reviewer needs:
   - A modal or dialog opened on load: set `initialOverlay` to its key in the scene, then reload the route.
   - A modal or dialog opened by interaction: click the element that has the matching `open` action, then capture. The dialog is a real dialog, so Escape closes it.
   - A toast: click the element with a `toast` action and capture within three seconds, before it clears.
7. Capture only what supports the review. The scene data is generic, but check each image for real names or data before sharing it.

## Output

Follow the repository's rules for where evidence lives. Name each file `<platform>-<id>-<state>-<width>-<scheme>.png`, for example `teams-task-dialog-open-1440-dark.png`. State in the hand-off which routes and states are covered and which are not. Do not claim Hub captured them.
