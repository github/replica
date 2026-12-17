import React from "react"
import { AddonPanel } from "storybook/internal/components"
import { GLOBALS_UPDATED, SET_GLOBALS } from "storybook/internal/core-events"
import { addons, types } from "storybook/manager-api"
import { create } from "storybook/theming"

import { UsagePanel } from "./usage-panel"

const brand = {
  brandTitle: "Replica Hub",
  brandUrl: "/?path=/story/hub-design-overview--taxonomy",
  brandTarget: "_self",
  colorPrimary: "#0969da",
  colorSecondary: "#8250df",
} as const
const lightTheme = create({ base: "light", ...brand })
const darkTheme = create({ base: "dark", ...brand })
const systemDark = window.matchMedia("(prefers-color-scheme: dark)")

// Mirrors the story color mode toolbar in hub/.storybook/preview.tsx.
function managerTheme(colorMode: unknown) {
  if (colorMode === "day" || colorMode === "light") return lightTheme
  if (colorMode === "night" || colorMode === "dark") return darkTheme

  return systemDark.matches ? darkTheme : lightTheme
}

function urlColorMode() {
  const globals = new URLSearchParams(window.location.search).get("globals") ?? ""

  return /(?:^|;)colorMode:(\w+)/.exec(globals)?.[1]
}

addons.register("replica/color-mode", (api) => {
  let colorMode: unknown = urlColorMode()
  function apply(next: unknown) {
    colorMode = next
    api.setOptions({ theme: managerTheme(colorMode) })
  }

  api.on(SET_GLOBALS, ({ globals }: { globals: Record<string, unknown> }) =>
    apply(globals.colorMode),
  )
  api.on(GLOBALS_UPDATED, ({ globals }: { globals: Record<string, unknown> }) =>
    apply(globals.colorMode),
  )
  systemDark.addEventListener("change", () => apply(colorMode))
})

addons.register("replica/component-usage", () => {
  addons.add("replica/component-usage/panel", {
    type: types.PANEL,
    title: "Used in",
    render: ({ active }) => (
      <AddonPanel active={!!active}>
        <UsagePanel />
      </AddonPanel>
    ),
  })
})

addons.setConfig({ theme: managerTheme(urlColorMode()) })
