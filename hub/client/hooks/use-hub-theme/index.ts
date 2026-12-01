import { useContext } from "react"

import { HubThemeContext } from "./context"

export function useHubTheme() {
  const theme = useContext(HubThemeContext)
  if (!theme) throw new Error("useHubTheme() requires HubThemeProvider")

  return theme
}
