import { BaseStyles, PortalContext, registerPortalRoot } from "@primer/react"
import { ThemeProvider } from "@primer/react/next"
import { useCallback, useId, useMemo, type ReactNode } from "react"

import "@/tokens/primer.css"
import styles from "./styles.module.css"

export function CanvasThemeProvider({
  colorMode,
  children,
}: {
  colorMode: "auto" | "light" | "dark"
  children: ReactNode
}) {
  const portalContainerName = useId()
  const portalContext = useMemo(() => ({ portalContainerName }), [portalContainerName])
  const register = useCallback(
    (element: HTMLDivElement | null) => {
      registerPortalRoot(element ?? document.body, portalContainerName)
    },
    [portalContainerName],
  )

  return (
    <div className={styles.theme}>
      <ThemeProvider colorMode={colorMode}>
        <BaseStyles className={`canvas-base ${styles.base}`}>
          <PortalContext value={portalContext}>
            <div ref={register} className={styles.portals} />
            {children}
          </PortalContext>
        </BaseStyles>
      </ThemeProvider>
    </div>
  )
}
