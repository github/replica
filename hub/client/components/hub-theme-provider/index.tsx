import { ThemeProvider as BrandThemeProvider } from "@primer/react-brand"
import { useLayoutEffect, useState, useSyncExternalStore } from "react"
import type { PropsWithChildren } from "react"

import { HubThemeContext } from "@hooks/use-hub-theme/context"
import type { HubColorMode, HubResolvedColorMode } from "@hooks/use-hub-theme/context"

function subscribeToSystemTheme(onChange: () => void) {
  const preference = window.matchMedia("(prefers-color-scheme: dark)")
  preference.addEventListener("change", onChange)

  return () => preference.removeEventListener("change", onChange)
}

function systemIsDark() {
  return window.matchMedia("(prefers-color-scheme: dark)").matches
}

function subscribeToNothing() {
  return () => {}
}

const storageKey = "replica:color-mode:v1"

function readSavedMode(): HubColorMode | undefined {
  try {
    const saved = localStorage.getItem(storageKey)
    return saved === "auto" || saved === "light" || saved === "dark" ? saved : undefined
  } catch {
    return undefined
  }
}

// An explicit colorMode (Storybook) controls the theme; otherwise the reviewer's choice is saved.
export function HubThemeProvider({
  children,
  colorMode,
}: PropsWithChildren<{ colorMode?: HubColorMode }>) {
  const [mode, setMode] = useState<HubColorMode>(colorMode ?? "auto")
  const [previousColorMode, setPreviousColorMode] = useState(colorMode)
  const systemDark = useSyncExternalStore(subscribeToSystemTheme, systemIsDark, () => false)
  const hydrated = useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  )

  if (colorMode !== previousColorMode) {
    setPreviousColorMode(colorMode)
    setMode(colorMode ?? "auto")
  }
  const remembered = colorMode === undefined
  const [restored, setRestored] = useState(false)

  // Restore only after hydration so the first client render matches the prerendered shell.
  if (remembered && hydrated && !restored) {
    setRestored(true)
    const saved = readSavedMode()
    if (saved) setMode(saved)
  }

  function changeColorMode(next: HubColorMode) {
    setMode(next)
    if (!remembered) return
    try {
      localStorage.setItem(storageKey, next)
    } catch {
      // The choice still applies to this page when storage is unavailable.
    }
  }

  const resolvedColorMode: HubResolvedColorMode =
    mode === "auto" ? (systemDark ? "dark" : "light") : mode

  useLayoutEffect(() => {
    // Hydration renders the server snapshot's light mode. Leave <html> unset so the
    // prerendered shell keeps its CSS system-preference fallback until the real mode.
    if (!hydrated) return
    const root = document.documentElement
    const previousMode = root.getAttribute("data-color-mode")
    root.setAttribute("data-color-mode", resolvedColorMode)

    return () => {
      if (previousMode === null) root.removeAttribute("data-color-mode")
      else root.setAttribute("data-color-mode", previousMode)
    }
  }, [hydrated, resolvedColorMode])

  return (
    <BrandThemeProvider className="hub-theme" colorMode={resolvedColorMode}>
      <HubThemeContext.Provider
        value={{ colorMode: mode, resolvedColorMode, setColorMode: changeColorMode }}
      >
        {children}
      </HubThemeContext.Provider>
    </BrandThemeProvider>
  )
}
