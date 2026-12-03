import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"

import type { ControlsPanelLayout } from "@components/prototype-controls-panel/types"
import { BrowserPrototypePreviewSurface } from "@features/browser-prototype-preview"
import { usePreviewNavigation } from "@hooks/use-canvas-preview-navigation"
import { useLocalPreviewRoute } from "@hooks/use-local-preview-route"
import { MAX_BROWSER_PREVIEW_URL_LENGTH } from "@hooks/use-local-preview-route/constants"
import { useControlsConnection } from "@hooks/use-prototype-controls-connection"
import { copy } from "@utils/prototype-canvas/en"

import type { BrowserPreviewConfig } from "./types"

export function BrowserPrototypePreview({ config }: { config: BrowserPreviewConfig }) {
  const shellRef = useRef<HTMLElement>(null)
  const cancelClick = useRef<(() => void) | null>(null)
  const [layout, setLayout] = useState<ControlsPanelLayout>({
    position: null,
    collapsed: false,
    collapsedGroups: {},
  })
  const [addressError, setAddressError] = useState("")
  const { frameRef, source, address, replaceAddress, appearance, reportRoute } =
    usePreviewNavigation({ ...config, shellRef, cancelClick })

  const persistAddress = useCallback((destination: string): Error | null => {
    try {
      saveAddress(destination)
      setAddressError("")
      return null
    } catch (cause) {
      const error =
        cause instanceof Error ? cause : new Error(copy.controlsLocalStorageFailed, { cause })
      setAddressError(error.message)
      return error
    }
  }, [])
  const replaceBrowserAddress = useCallback(
    (destination: string) => {
      const error = persistAddress(destination)
      if (error) throw error
      replaceAddress(destination)
    },
    [persistAddress, replaceAddress],
  )
  const controls = useControlsConnection({
    ...config,
    frameRef,
    address,
    replaceAddress: replaceBrowserAddress,
  })
  useLocalPreviewRoute({ frameRef, previewUrl: source, onRouteChange: reportRoute })

  useEffect(() => {
    const effect = new AbortController()
    queueMicrotask(() => {
      if (!effect.signal.aborted) persistAddress(address)
    })
    return () => effect.abort()
  }, [address, persistAddress])
  useLayoutEffect(() => {
    document.body.classList.remove("renderer-loading")
  }, [])

  const connection = controls.connection
  return (
    <BrowserPrototypePreviewSurface
      name={config.name}
      source={source}
      frameRef={frameRef}
      shellRef={shellRef}
      appearance={appearance}
      state={
        controls.state && addressError
          ? { ...controls.state, storageError: addressError }
          : controls.state
      }
      connection={
        connection && {
          command: (...args) => connection.command(...args),
          resetAll: () => connection.resetAll(),
          retry: () => {
            if (addressError) persistAddress(address)
            connection.retry()
          },
        }
      }
      layout={layout}
      onLayoutChange={setLayout}
    />
  )
}

function saveAddress(destination: string) {
  if (destination.length > MAX_BROWSER_PREVIEW_URL_LENGTH)
    throw new Error(copy.browserAddressTooLong)
  const wrapper = new URL(window.location.href)
  if (wrapper.searchParams.get("url") === destination) return
  wrapper.searchParams.set("url", destination)
  window.history.replaceState(window.history.state, "", wrapper)
}
