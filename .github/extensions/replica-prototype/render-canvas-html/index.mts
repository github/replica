import type { CanvasContext } from "../create-canvas-context/index.mjs"

type CanvasPreview = Pick<CanvasContext, "normalizedUrl" | "name" | "improvementThreadsSample"> & {
  previewUrl?: string
  monitorPrototype?: boolean
}
type BrowserPreview = { surface: "browser"; prototypeUrl: string; previewUrl: string; name: string }

export function renderCanvasHtml(input: CanvasPreview, token: string): string
export function renderCanvasHtml(input: BrowserPreview): string
export function renderCanvasHtml(input: CanvasPreview | BrowserPreview, token?: string) {
  const browser = "surface" in input
  const bootstrap = JSON.stringify(
    browser
      ? {
          surface: "browser",
          name: input.name,
          prototypeUrl: input.prototypeUrl,
          previewUrl: input.previewUrl,
        }
      : {
          prototypeUrl: input.normalizedUrl,
          previewUrl: input.previewUrl,
          name: input.name,
          token,
          monitorPrototype: input.monitorPrototype === true,
          pickAndPolish: true,
          slowIdleNotesPolling: process.platform === "win32",
          ...(input.improvementThreadsSample ? { improvementThreadsSample: true } : {}),
        },
  ).replaceAll("<", "\\u003c")
  const title = browser ? input.name : `${input.name} · Replica`

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <link rel="stylesheet" href="/assets/renderer.css">
  <link rel="stylesheet" href="/assets/renderer-overflow.css">
</head>
<body class="renderer-loading">
  <div id="root"></div>
  <script>window.__REPLICA_CANVAS__ = ${bootstrap};</script>
  <script type="module" src="/assets/renderer.js"></script>
</body>
</html>`
}

function escapeHtml(value: unknown) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}
