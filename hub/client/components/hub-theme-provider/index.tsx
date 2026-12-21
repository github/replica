import { PortalContext, registerPortalRoot } from "@primer/react"
import { ThemeProvider } from "@primer/react/next"
import { useCallback, useId, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react"
import type { PropsWithChildren } from "react"

import { HubThemeContext } from "@hooks/use-hub-theme/context"
import type { HubColorMode, HubResolvedColorMode } from "@hooks/use-hub-theme/context"
import "@/tokens/primer.css"
import styles from "./styles.module.css"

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

  // Primer overlays otherwise portal under <body> at z-index 1, below the fixed sidebar.
  const portalContainerName = useId()
  const portalContext = useMemo(() => ({ portalContainerName }), [portalContainerName])
  const registerPortal = useCallback(
    (element: HTMLDivElement | null) => {
      registerPortalRoot(element ?? document.body, portalContainerName)
    },
    [portalContainerName],
  )

  const resolvedColorMode: HubResolvedColorMode =
    mode === "auto" ? (systemDark ? "dark" : "light") : mode

  useLayoutEffect(() => {
    // Hydration renders the server snapshot's light mode. Leave <html> on the prerendered
    // "auto" mode so Primer follows the system preference until the real mode is known.
    if (!hydrated) return
    const root = document.documentElement
    const previousMode = root.getAttribute("data-color-mode")
    const previousLight = root.getAttribute("data-light-theme")
    const previousDark = root.getAttribute("data-dark-theme")
    root.setAttribute("data-color-mode", resolvedColorMode)
    root.setAttribute("data-light-theme", "light")
    root.setAttribute("data-dark-theme", "dark")

    return () => {
      if (previousMode === null) root.removeAttribute("data-color-mode")
      else root.setAttribute("data-color-mode", previousMode)
      if (previousLight === null) root.removeAttribute("data-light-theme")
      else root.setAttribute("data-light-theme", previousLight)
      if (previousDark === null) root.removeAttribute("data-dark-theme")
      else root.setAttribute("data-dark-theme", previousDark)
    }
  }, [hydrated, resolvedColorMode])

  return (
    <ThemeProvider colorMode={resolvedColorMode} contextOnly>
      <div className="hub-theme" data-color-mode={resolvedColorMode}>
        <HubThemeContext.Provider
          value={{ colorMode: mode, resolvedColorMode, setColorMode: changeColorMode }}
        >
          <PortalContext value={portalContext}>
            <div ref={registerPortal} className={styles.portals} />
            {children}
          </PortalContext>
        </HubThemeContext.Provider>
      </div>
    </ThemeProvider>
  )
}
