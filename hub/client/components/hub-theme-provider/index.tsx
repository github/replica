import { ThemeProvider as BrandThemeProvider } from "@primer/react-brand"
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

export function HubThemeProvider({
  children,
  colorMode = "auto",
}: PropsWithChildren<{ colorMode?: HubColorMode }>) {
  const [mode, setMode] = useState<HubColorMode>(colorMode)
  const [previousColorMode, setPreviousColorMode] = useState(colorMode)
  const systemDark = useSyncExternalStore(subscribeToSystemTheme, systemIsDark, () => false)
  const hydrated = useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  )

  if (colorMode !== previousColorMode) {
    setPreviousColorMode(colorMode)
    setMode(colorMode)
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
    // Hydration renders the server snapshot's light mode. Leave <html> unset so the
    // prerendered shell keeps its CSS system-preference fallback until the real mode.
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
      <BrandThemeProvider className="hub-theme" colorMode={resolvedColorMode}>
        <HubThemeContext.Provider
          value={{ colorMode: mode, resolvedColorMode, setColorMode: setMode }}
        >
          <PortalContext value={portalContext}>
            <div ref={registerPortal} className={styles.portals} />
            {children}
          </PortalContext>
        </HubThemeContext.Provider>
      </BrandThemeProvider>
    </ThemeProvider>
  )
}
