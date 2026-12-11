import type { ReactNode } from "react"

import { CanvasThemeProvider } from "@components/canvas-theme-provider"
import { HubAlert } from "@components/hub-alert"
import { BrowserBar } from "@components/prototype-browser-bar"
import { CanvasServerConnection } from "@features/canvas-server-connection"
import type { ServerConnection } from "@features/canvas-server-connection/types"
import { useCanvasAppearance } from "@hooks/use-canvas-appearance"

import "../styles.css"

type Props = {
  connection: ServerConnection
  onConnected: () => void
  initialAppearance?: "light" | "dark"
  healthError?: string
  children?: ReactNode
}

export function ServerConnectionShell({
  connection,
  onConnected,
  initialAppearance,
  healthError,
  children,
}: Props) {
  const { appearance, setAppearance } = useCanvasAppearance(initialAppearance)

  return (
    <CanvasThemeProvider colorMode={appearance}>
      <main className="canvas-shell canvas-shell--waiting">
        <BrowserBar appearance={appearance} onAppearanceChange={setAppearance} />
        <div className="canvas-shell__connection">
          {healthError ? (
            <HubAlert variant="critical" layout="compact" title={healthError} />
          ) : null}
          {children}
          <CanvasServerConnection connection={connection} onConnected={onConnected} />
        </div>
      </main>
    </CanvasThemeProvider>
  )
}
