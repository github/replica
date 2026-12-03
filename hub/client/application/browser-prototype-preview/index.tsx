import { useCallback, useLayoutEffect, useRef, useState } from "react"

import type { ControlsPanelLayout } from "@components/prototype-controls-panel/types"
import { BrowserPrototypePreviewSurface } from "@features/browser-prototype-preview"
import { usePreviewNavigation } from "@hooks/use-canvas-preview-navigation"
import { useLocalPreviewRoute } from "@hooks/use-local-preview-route"
import { MAX_BROWSER_PREVIEW_URL_LENGTH } from "@hooks/use-local-preview-route/constants"
import { useControlsConnection } from "@hooks/use-prototype-controls-connection"
import { browserPreviewCopy } from "@utils/prototype-canvas/browser-en"
import { copy } from "@utils/prototype-canvas/en"
import { resolvePreviewRouteAddress } from "@utils/resolve-preview-route-address"

import type { BrowserPreviewConfig } from "./types"

export function BrowserPrototypePreview({ config }: { config: BrowserPreviewConfig }) {
  const shellRef = useRef<HTMLElement>(null)
  const cancelClick = useRef<(() => void) | null>(null)
  const currentAddress = useRef(config.prototypeUrl)
  const [layout, setLayout] = useState<ControlsPanelLayout>({
    position: null,
    collapsed: false,
    collapsedGroups: {},
  })
  const [addressError, setAddressError] = useState("")
  const { frameKey, frameRef, source, address, replaceAddress, appearance, reloadAddress } =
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
      currentAddress.current = destination
      replaceAddress(destination)
    },
    [persistAddress, replaceAddress],
  )
  const controls = useControlsConnection({
    ...config,
    frameRef,
    address,
    readAddress: () => currentAddress.current,
    replaceAddress: replaceBrowserAddress,
  })
  useLocalPreviewRoute({
    frameRef,
    previewUrl: source,
    onRouteChange: (route) => {
      const destination = resolvePreviewRouteAddress(currentAddress.current, route)
      if (destination === currentAddress.current) return

      currentAddress.current = destination
      replaceAddress(destination)
      persistAddress(destination)
    },
  })
  useLayoutEffect(() => {
    document.body.classList.remove("renderer-loading")
  }, [])

  const connection = controls.connection
  return (
    <BrowserPrototypePreviewSurface
      name={config.name}
      source={source}
      frameKey={frameKey}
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
            if (addressError && persistAddress(currentAddress.current)) return
            // A new document retries the bridge's one-time definitions request.
            if (controls.state?.status === "invalid-config") {
              reloadAddress(currentAddress.current)
              return
            }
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
    throw new Error(browserPreviewCopy.addressTooLong)
  const wrapper = new URL(window.location.href)
  if (wrapper.searchParams.get("url") === destination) return
  wrapper.searchParams.set("url", destination)
  window.history.replaceState(window.history.state, "", wrapper)
}
