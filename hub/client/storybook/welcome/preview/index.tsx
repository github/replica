import { useEffect, useRef, useSyncExternalStore } from "react"

import welcomeHtml from "../../../../../welcome/public/index.html?raw"
import welcomeCss from "../../../../../welcome/public/styles.css?raw"
import welcomeApp from "../../../../../welcome/public/app.js?raw"
import pixelGrid from "../../../../../welcome/public/pixel-grid.js?raw"
import mark from "../../../components/replica-logo/replica-mark.svg?raw"
import runtime from "./runtime.js?raw"
import type { WelcomeScenario } from "./types"

const darkMode = "(prefers-color-scheme: dark)"

function subscribeToColorScheme(onChange: () => void) {
  const media = matchMedia(darkMode)
  media.addEventListener("change", onChange)
  return () => media.removeEventListener("change", onChange)
}

function dataUrl(type: string, source: string) {
  return `data:${type},${encodeURIComponent(source)}`
}

function replaceAsset(source: string, marker: string, replacement: string) {
  if (!source.includes(marker)) throw new Error(`Missing Welcome preview asset: ${marker}`)
  return source.replace(marker, () => replacement)
}

// Inline scripts so every browser engine runs them; some block data: module imports in sandboxes.
function inlineScript(source: string) {
  return `<script type="module">${source.replace(/<\/script/gi, "<\\/script")}</script>`
}

function previewDocument(scenario: WelcomeScenario, dark: boolean) {
  const app = replaceAsset(
    welcomeApp,
    "export async function startWelcome",
    "async function startWelcome",
  )
  const bootstrap = `const startWelcome = (() => {
${app}
return startWelcome
})()
await (async () => {
${runtime}
await showWelcomeStory(startWelcome, ${JSON.stringify(scenario)})
})()`
  const css = welcomeCss
    .replace(darkMode, dark ? "all" : "not all")
    .replace("color-scheme: light dark;", `color-scheme: ${dark ? "dark" : "light"};`)
  const brandedCss = replaceAsset(css, "/brand/mark.svg", dataUrl("image/svg+xml", mark))
  let html = welcomeHtml.replace(
    "<head>",
    `<head>
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; form-action 'none'">
      <base target="_blank">`,
  )
  html = replaceAsset(html, '<link rel="icon" href="/brand/icon.svg" type="image/svg+xml" />', "")
  html = replaceAsset(
    html,
    '<link rel="stylesheet" href="/styles.css" />',
    `<style>${brandedCss}</style>`,
  )
  html = replaceAsset(
    html,
    '<script type="module" src="/pixel-grid.js"></script>',
    inlineScript(pixelGrid),
  )
  return replaceAsset(
    html,
    '<script type="module" src="/start.js"></script>',
    inlineScript(bootstrap),
  )
}

export function WelcomePreview({
  scenario,
  colorMode,
}: {
  scenario: WelcomeScenario
  colorMode?: string
}) {
  const systemDark = useSyncExternalStore(
    subscribeToColorScheme,
    () => matchMedia(darkMode).matches,
    () => false,
  )
  const dark = colorMode === "night" || (colorMode !== "day" && systemDark)
  const frame = useRef<HTMLIFrameElement>(null)
  const html = previewDocument(scenario, dark)

  // Some browsers render only frames loaded from http, so write the page into a blank fixture.
  useEffect(() => {
    const element = frame.current
    if (!element) return
    let written = false
    function write() {
      const target = element?.contentDocument
      if (written || !target?.URL.endsWith("/welcome-frame.html")) return
      if (target.readyState !== "complete") return
      written = true
      const page = new DOMParser().parseFromString(html, "text/html")
      target.documentElement.replaceWith(target.adoptNode(page.documentElement))
      // Parsed scripts are inert, so replace each one with a live copy in document order.
      for (const parsed of target.querySelectorAll("script")) {
        const script = target.createElement("script")
        script.type = parsed.type
        script.textContent = parsed.textContent
        parsed.replaceWith(script)
      }
    }
    element.addEventListener("load", write)
    write()
    return () => element.removeEventListener("load", write)
  }, [html])

  return (
    <iframe
      key={html}
      ref={frame}
      title="Replica Welcome"
      src="./prototype-preview/welcome-frame.html"
      sandbox="allow-scripts allow-same-origin allow-forms"
      allow="focus-without-user-activation *"
      style={{ display: "block", width: "100%", height: "100vh", border: 0 }}
    />
  )
}
