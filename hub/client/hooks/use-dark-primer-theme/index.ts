import { useTheme } from "@primer/react/next"

export function useDarkPrimerTheme() {
  const { resolvedColorMode } = useTheme()
  return resolvedColorMode === "dark" || resolvedColorMode === "night"
}
