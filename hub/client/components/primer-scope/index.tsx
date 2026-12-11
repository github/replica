import { BaseStyles } from "@primer/react"
import { ThemeProvider } from "@primer/react/next"
import type { PropsWithChildren } from "react"

import { useHubTheme } from "@hooks/use-hub-theme"

import "@primer/primitives/dist/css/primitives.css"
import "@primer/primitives/dist/css/functional/themes/light.css"
import "@primer/primitives/dist/css/functional/themes/dark.css"

/**
 * Renders Primer React content in Hub's resolved color mode. Screens adopting Primer React under
 * ADR 0004 wrap their content in this scope until Hub's shell migrates; it sits inside
 * HubThemeProvider, so the Hub color preference applies to both systems.
 */
export function PrimerScope({ children }: PropsWithChildren) {
  const { resolvedColorMode } = useHubTheme()
  return (
    <ThemeProvider colorMode={resolvedColorMode === "dark" ? "night" : "day"}>
      <BaseStyles>{children}</BaseStyles>
    </ThemeProvider>
  )
}
