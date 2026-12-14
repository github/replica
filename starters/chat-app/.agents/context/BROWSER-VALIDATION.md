# Chat app browser validation

## Target and readiness

Follow the [Replica canvas preflight](../../REPLICA.md#canvas-preflight) before preview startup. Verify the server serves the Chat app (the scene list heading is "Chat app prototypes") and use its printed URL. Routes are hash routes, so keep the exact path and hash: `/#/<platform>/<id>`.

## Browser workflow

Use the [shared browser workflow](../skills/browser-canvas-validation/WORKFLOW.md) and [Replica browser instructions](../../REPLICA-AGENTS.md#browser-validation-and-playwright-fallback) for fresh rendered structure, safe interactions, isolation, bounded recovery and evidence.

## Verification

Open the scene's route and wait for its heading, which is the scene `title`. Check the changed message, then every wired element: scene changes, modal or dialog open and close (button and Escape), and toasts, which clear after three seconds. A scene is light unless `chrome.colorScheme` is `"dark"`, so a browser color preference does not change it. Check a narrow width of about 390 pixels. For screenshots, follow the [capture-scene skill](../skills/capture-scene/SKILL.md). The app sends no network requests, so a successful route load does not show that a payload is valid in Slack or Teams. Report unverified checks.
