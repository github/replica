import { useCallback, useLayoutEffect, useRef, useState } from "react"

import type { ControlsPanelLayout } from "@components/prototype-controls-panel/types"
import { BrowserPrototypePreviewSurface } from "@features/browser-prototype-preview"
import { usePreviewNavigation } from "@hooks/use-canvas-preview-navigation"
import { useLocalPreviewRoute } from "@hooks/use-local-preview-route"
import { useControlsConnection } from "@hooks/use-prototype-controls-connection"
import { browserPreviewCopy } from "@utils/prototype-canvas/browser-en"
import { copy } from "@utils/prototype-canvas/en"
import { encodeControlValues } from "@utils/prototype-controls-url/encode-control-values"
import { resolvePreviewRouteAddress } from "@utils/resolve-preview-route-address"

import { MAX_BROWSER_PREVIEW_URL_LENGTH } from "./constants"
import type { BrowserPreviewConfig } from "./types"

export function BrowserPrototypePreview({ config }: { config: BrowserPreviewConfig }) {
  const shellRef = useRef<HTMLElement>(null)
  const cancelClick = useRef<(() => void) | null>(null)
  const currentAddress = useRef(config.prototypeUrl)
  const routeTooLong = useRef(false)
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
      if (routeTooLong.current) throw new Error(browserPreviewCopy.addressTooLong)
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
  const rememberAddress = useCallback(
    (destination: string) => {
      currentAddress.current = destination
      replaceAddress(destination)
    },
    [replaceAddress],
  )
  const replaceBrowserAddress = useCallback(
    (destination: string) => {
      const error = persistAddress(destination)
      if (error) throw error
      rememberAddress(destination)
    },
    [persistAddress, rememberAddress],
  )
  function addressWithOptions(options: URLSearchParams) {
    const active = new URL(currentAddress.current)
    return resolvePreviewRouteAddress(active.href, active, { overrides: options })
  }

  const controls = useControlsConnection({
    ...config,
    frameRef,
    address,
    readAddress: () => currentAddress.current,
    replaceAddress: (destination) =>
      replaceBrowserAddress(addressWithOptions(new URL(destination).searchParams)),
  })
  useLocalPreviewRoute({
    frameRef,
    previewUrl: source,
    onRouteChange: (route) => {
      const wasTooLong = routeTooLong.current
      routeTooLong.current = route === null
      if (route === null) {
        setAddressError(browserPreviewCopy.addressTooLong)
        return
      }

      const destination = resolvePreviewRouteAddress(currentAddress.current, route, {
        compareRawQuery: true,
      })
      if (destination === currentAddress.current && !wasTooLong) return

      rememberAddress(destination)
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
            const state = connection.getSnapshot()
            if (addressError || state.storageError) {
              try {
                const hasLiveOptions =
                  state.runtimeAvailable &&
                  (state.status === "ready" || state.status === "no-controls")
                const destination =
                  state.storageError && hasLiveOptions
                    ? addressWithOptions(
                        new URLSearchParams(encodeControlValues(connection.getControlValues())),
                      )
                    : currentAddress.current
                replaceBrowserAddress(destination)
              } catch (error) {
                setAddressError(
                  error instanceof Error ? error.message : copy.controlsLocalStorageFailed,
                )
                return
              }
            }
            // A new document retries the bridge's one-time definitions request.
            if (state.status === "invalid-config") {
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
