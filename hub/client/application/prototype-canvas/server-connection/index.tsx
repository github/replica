import { ThemeProvider } from "@primer/react-brand"
import { useState } from "react"

import { HubAlert } from "@components/hub-alert"
import { BrowserBar } from "@components/prototype-browser-bar"
import { CanvasServerConnection } from "@features/canvas-server-connection"
import type { ServerConnection } from "@features/canvas-server-connection/types"

import "../styles.css"

type Props = {
  connection: ServerConnection
  onConnected: () => void
  initialAppearance?: "light" | "dark"
  healthError?: string
}

export function ServerConnectionShell({
  connection,
  onConnected,
  initialAppearance,
  healthError,
}: Props) {
  const [appearance, setAppearance] = useState<"light" | "dark">(
    () =>
      initialAppearance ??
      (window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light"),
  )

  return (
    <ThemeProvider colorMode={appearance} className="canvas-base">
      <main className="canvas-shell canvas-shell--waiting">
        <BrowserBar appearance={appearance} onAppearanceChange={setAppearance} />
        <div className="canvas-shell__connection">
          {healthError ? (
            <HubAlert variant="critical" layout="compact" title={healthError} />
          ) : null}
          <CanvasServerConnection connection={connection} onConnected={onConnected} />
        </div>
      </main>
    </ThemeProvider>
  )
}
