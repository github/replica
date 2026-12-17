import { useCallback, useRef, useState } from "react"

import { HubConnectionDialog } from "@components/prototype-hub-connection-dialog"
import { CanvasPrototypeCreation } from "@features/canvas-prototype-creation"
import { useCanvasCreation } from "@hooks/use-canvas-creation"
import { useHubConnection } from "@hooks/use-canvas-hub-connection"
import { useHubStatus } from "@hooks/use-canvas-hub-status"

export function Creation({ token }: { token: string }) {
  const [, setError] = useState("")
  const opener = useRef<HTMLButtonElement>(null)
  const onStatus = useCallback(() => {}, [])
  const hub = useHubStatus({ token, onStatus, onError: setError })
  const connection = useHubConnection({
    token,
    status: hub.status,
    onStatusChange: hub.refresh,
    onSelectHub: hub.select,
    offerOnOpen: false,
  })
  const creation = useCanvasCreation(token, hub.status)

  return (
    <>
      <CanvasPrototypeCreation {...creation} onConnect={connection.showAndConnect} />
      {connection.open ? (
        <HubConnectionDialog
          status={hub.status}
          pairing={connection.pairing}
          connecting={connection.connecting}
          error={connection.error}
          onConnect={connection.connect}
          onSelectHub={hub.select}
          onResetHub={hub.reset}
          onCancelPairing={connection.cancel}
          onClose={connection.close}
          hubButtonRef={opener}
        />
      ) : null}
    </>
  )
}
