import { createContext } from "react"

export type HubColorMode = "auto" | "light" | "dark"

export type HubResolvedColorMode = Exclude<HubColorMode, "auto">

export const HubThemeContext = createContext<{
  colorMode: HubColorMode
  resolvedColorMode: HubResolvedColorMode
  setColorMode: (mode: HubColorMode) => void
} | null>(null)
