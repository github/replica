import type { Preview } from "@storybook/react-vite"
import { GLOBALS_UPDATED, SET_GLOBALS } from "storybook/internal/core-events"
import { addons } from "storybook/preview-api"
import componentUsageIndex from "virtual:storybook-component-usage"

import { HubThemeProvider } from "@/components/hub-theme-provider"
import { CanvasThemeProvider } from "@/components/canvas-theme-provider"
import "@/tokens/base.css"

import "./preview.css"

function hubColorMode(value: unknown): "auto" | "light" | "dark" {
  if (value === "light" || value === "dark") return value
  if (value === "day") return "light"
  if (value === "night") return "dark"

  return "auto"
}

function resolvedHubColorMode(value: unknown): "light" | "dark" {
  const colorMode = hubColorMode(value)

  if (colorMode !== "auto") return colorMode
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
}

function urlColorMode() {
  const globals = new URLSearchParams(window.location.search).get("globals") ?? ""

  return /(?:^|;)colorMode:(\w+)/.exec(globals)?.[1]
}

const channel = addons.getChannel()
let currentColorMode: unknown = urlColorMode()

function syncDocumentColorMode(value: unknown) {
  currentColorMode = value
  document.documentElement.dataset.colorMode = resolvedHubColorMode(value)
}

function syncGlobalsColorMode({ globals }: { globals: Record<string, unknown> }) {
  syncDocumentColorMode(globals.colorMode)
}

function syncSystemColorMode() {
  if (hubColorMode(currentColorMode) === "auto") syncDocumentColorMode(currentColorMode)
}

channel.on(SET_GLOBALS, syncGlobalsColorMode)
channel.on(GLOBALS_UPDATED, syncGlobalsColorMode)

const systemColorMode = window.matchMedia("(prefers-color-scheme: dark)")
systemColorMode.addEventListener("change", syncSystemColorMode)

if (import.meta.hot) {
  function sendUsageIndex() {
    channel.emit("storybook/component-usage", componentUsageIndex)
  }
  channel.on("storybook/component-usage/request", sendUsageIndex)
  import.meta.hot.on("storybook/component-usage", (index) => {
    Object.assign(componentUsageIndex, index)
    sendUsageIndex()
  })
  import.meta.hot.dispose(() => {
    channel.off("storybook/component-usage/request", sendUsageIndex)
    channel.off(SET_GLOBALS, syncGlobalsColorMode)
    channel.off(GLOBALS_UPDATED, syncGlobalsColorMode)
    systemColorMode.removeEventListener("change", syncSystemColorMode)
  })
}

const preview: Preview = {
  decorators: [
    (Story, context) => (
      <HubThemeProvider colorMode={hubColorMode(context.globals.colorMode)}>
        {context.title.startsWith("Prototype canvas/") ||
        context.title.startsWith("Components/Prototype canvas/") ? (
          <CanvasThemeProvider colorMode={hubColorMode(context.globals.colorMode)}>
            <Story />
          </CanvasThemeProvider>
        ) : (
          <Story />
        )}
      </HubThemeProvider>
    ),
  ],
  globalTypes: {
    colorMode: {
      description: "Hub color mode",
      toolbar: {
        icon: "paintbrush",
        items: [
          { value: "auto", title: "System" },
          { value: "day", title: "Light" },
          { value: "night", title: "Dark" },
        ],
      },
    },
  },
  initialGlobals: {
    colorMode: "auto",
  },
  parameters: {
    componentUsageIndex,
    controls: { expanded: true },
    options: {
      storySort: {
        method: "alphabetical",
        order: ["Components", "Prototype canvas", "Hub", ["Design", "Pages", "Features"]],
      },
    },
    viewport: {
      options: {
        mobile: {
          name: "Mobile",
          styles: { width: "390px", height: "844px" },
        },
        tablet: {
          name: "Tablet",
          styles: { width: "768px", height: "1024px" },
        },
        narrowDesktop: {
          name: "Narrow desktop",
          styles: { width: "1024px", height: "768px" },
        },
        desktop: {
          name: "Desktop",
          styles: { width: "1440px", height: "900px" },
        },
      },
    },
  },
}

export default preview
