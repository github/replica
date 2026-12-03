import type { CanvasContext } from "../create-canvas-context/index.mjs"

type CanvasPreview = Pick<CanvasContext, "normalizedUrl" | "name" | "improvementThreadsSample"> & {
  previewUrl?: string
}
type BrowserPreview = { surface: "browser"; prototypeUrl: string; previewUrl: string; name: string }

export function renderCanvasHtml(input: CanvasPreview, token: string, setupUrl?: string): string
export function renderCanvasHtml(input: BrowserPreview): string
export function renderCanvasHtml(
  input: CanvasPreview | BrowserPreview,
  token?: string,
  setupUrl?: string,
) {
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
          pickAndPolish: true,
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
</head>
<body class="renderer-loading">
  <div id="root"></div>
  <script>window.__REPLICA_CANVAS__ = ${bootstrap};</script>
  <script type="module" src="/assets/renderer.js"></script>
  ${
    !browser && setupUrl
      ? `<p id="prototype-connection-error" role="alert"></p>
  <script>
    const setupUrl = ${JSON.stringify(setupUrl).replaceAll("<", "\\u003c")}
    async function checkPrototype() {
      try {
        const response = await fetch("/api/prototype/status", {
          headers: { "X-Replica-Canvas-Token": window.__REPLICA_CANVAS__.token },
        })
        const status = await response.json()
        if (!response.ok) throw new Error(status.error || "Could not check the prototype server.")
        if (!status.available) {
          window.location.replace(setupUrl)
          return
        }
        document.querySelector("#prototype-connection-error").textContent = ""
      } catch (error) {
        document.querySelector("#prototype-connection-error").textContent = error.message
      }
      setTimeout(checkPrototype, 5000)
    }
    checkPrototype()
  </script>`
      : ""
  }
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
