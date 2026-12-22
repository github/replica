import { createRef, useCallback, useEffect, useRef, useState, type RefObject } from "react"

import { useCanvasAppearance } from "@hooks/use-canvas-appearance"
import { copy } from "@utils/prototype-canvas/en"
import type { HubStatus } from "@utils/prototype-canvas/types"
import { readPreviewApplicationQuery } from "@utils/read-preview-application-query"
import { resolvePreviewRouteAddress } from "@utils/resolve-preview-route-address"
import type { PendingPreviewClick, PreviewNavigation, PreviewRoute } from "./types"

type Props = {
  prototypeUrl: string
  previewUrl?: string
  shellRef: RefObject<HTMLElement | null>
  cancelClick: PendingPreviewClick
}

type OutgoingRoute = { route: PreviewRoute; awaitingLoad: boolean }

function sameApplicationRoute(first: PreviewRoute, second: PreviewRoute) {
  return (
    first.pathname === second.pathname &&
    first.hash === second.hash &&
    new URLSearchParams(readPreviewApplicationQuery(first.search)).toString() ===
      new URLSearchParams(readPreviewApplicationQuery(second.search)).toString()
  )
}

function sameDocumentFragmentNavigation(current: PreviewRoute, destination: URL) {
  return (
    current.pathname === destination.pathname &&
    new URLSearchParams(readPreviewApplicationQuery(current.search)).toString() ===
      new URLSearchParams(readPreviewApplicationQuery(destination.search)).toString() &&
    destination.href.includes("#")
  )
}

/** Keeps iframe identity and browser history stable across unrelated canvas updates. */
export function usePreviewNavigation({ prototypeUrl, previewUrl, shellRef, cancelClick }: Props) {
  const [{ key: frameKey, ref: frameRef }, setPreviewFrame] = useState(() => ({
    key: 0,
    ref: createRef<HTMLIFrameElement>(),
  }))
  const [preview, setPreview] = useState({ input: prototypeUrl, url: prototypeUrl })
  const [navigation, setNavigation] = useState<PreviewNavigation>({
    input: prototypeUrl,
    entries: [prototypeUrl],
    index: 0,
  })
  const { appearance, setAppearance } = useCanvasAppearance()
  const [liveRoute, setLiveRoute] = useState<PreviewRoute | null>(null)
  const outgoingRoute = useRef<OutgoingRoute | null>(null)
  const initialized = useRef<string | null>(null)
  const currentNavigation =
    navigation.input === prototypeUrl
      ? navigation
      : { input: prototypeUrl, entries: [prototypeUrl], index: 0 }
  const address = currentNavigation.entries[currentNavigation.index]!
  const cancelPendingClick = useCallback(() => cancelClick.current?.(), [cancelClick])
  const replaceAddress = useCallback(
    (address: string) => {
      if (new URL(address).origin !== new URL(prototypeUrl).origin)
        throw new Error(copy.startPageOrigin)
      setNavigation((current) => {
        const entries = [...current.entries]
        entries[current.index] = address
        return { ...current, entries }
      })
    },
    [prototypeUrl],
  )

  const initialize = useCallback(
    (status: HubStatus) => {
      if (initialized.current === prototypeUrl) return
      initialized.current = prototypeUrl
      const url = new URL(prototypeUrl)
      const ownsStartPage =
        status.state === "connected" &&
        (status.prototype?.startPageSet ?? status.prototype?.startPage !== undefined)
      const startPage = ownsStartPage ? status.prototype?.startPage : status.localStartPage
      if (url.pathname !== "/" || url.search || url.hash || !startPage) return

      const destination = new URL(startPage, url)
      if (destination.origin !== url.origin) throw new Error(copy.startPageOrigin)

      setPreview({ input: prototypeUrl, url: destination.href })
      setNavigation({ input: prototypeUrl, entries: [destination.href], index: 0 })
    },
    [prototypeUrl],
  )

  function reloadAddress(destination: string) {
    outgoingRoute.current = null
    cancelPendingClick()
    setLiveRoute(null)
    setPreview({ input: prototypeUrl, url: destination })
    setPreviewFrame((current) => ({
      key: current.key + 1,
      ref: createRef<HTMLIFrameElement>(),
    }))
  }

  function reload() {
    reloadAddress(address)
  }

  function loadAddress(url: string) {
    const currentSource = preview.input === prototypeUrl ? preview.url : prototypeUrl
    const previousOutgoingRoute = outgoingRoute.current
    outgoingRoute.current = null
    if (frameRef.current && url !== currentSource) {
      const current = liveRoute ?? previousOutgoingRoute?.route ?? new URL(currentSource)
      const destination = new URL(url)
      if (!sameApplicationRoute(current, destination))
        outgoingRoute.current = {
          route: current,
          awaitingLoad: !sameDocumentFragmentNavigation(current, destination),
        }
    }
    setPreview({ input: prototypeUrl, url })
  }

  function navigate(url: string) {
    if (url === address) {
      reload()
      return
    }

    setNavigation((current) => {
      const history = current.input === prototypeUrl ? current : currentNavigation
      return {
        ...history,
        entries: [...history.entries.slice(0, history.index + 1), url],
        index: history.index + 1,
      }
    })
    loadAddress(url)
  }

  function travel(index: number) {
    const url = currentNavigation.entries[index]
    if (!url) return

    setNavigation({ ...currentNavigation, index })
    loadAddress(url)
  }

  const reportRoute = useCallback(
    (route: PreviewRoute, replace = false) => {
      // A repeat may come from the page being left. A changed route can arrive without a load.
      const outgoing = outgoingRoute.current
      if (outgoing && sameApplicationRoute(outgoing.route, route)) return
      if (!outgoing?.awaitingLoad) outgoingRoute.current = null
      setLiveRoute(route)
      setNavigation((current) => {
        const history =
          current.input === prototypeUrl
            ? current
            : { input: prototypeUrl, entries: [prototypeUrl], index: 0 }
        const address = history.entries[history.index]!
        const destination = resolvePreviewRouteAddress(address, route)
        if (destination === address) return history

        if (replace) {
          const entries = [...history.entries]
          entries[history.index] = destination
          return { ...history, entries }
        }

        return {
          ...history,
          entries: [...history.entries.slice(0, history.index + 1), destination],
          index: history.index + 1,
        }
      })
    },
    [prototypeUrl],
  )

  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return

    function onLoad() {
      outgoingRoute.current = null
      cancelPendingClick()
      setLiveRoute(null)
    }
    frame.addEventListener("load", onLoad)
    return () => {
      cancelPendingClick()
      frame.removeEventListener("load", onLoad)
    }
  }, [cancelPendingClick, frameRef])

  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return

    const origin = new URL(previewUrl ?? prototypeUrl).origin
    const nonce = crypto.randomUUID()
    function sendTheme() {
      const theme = shellRef.current?.closest(".canvas-base")
      if (!theme) return

      frame?.contentWindow?.postMessage(
        {
          type: "replica:canvas:theme",
          nonce,
          accent: window.getComputedStyle(theme).getPropertyValue("--fgColor-accent").trim(),
        },
        origin,
      )
    }
    function receive(event: MessageEvent<{ type?: unknown } | null>) {
      if (
        event.source === frame?.contentWindow &&
        event.origin === origin &&
        event.data?.type === "replica:canvas:ready"
      )
        sendTheme()
    }
    frame.addEventListener("load", sendTheme)
    window.addEventListener("message", receive)
    sendTheme()
    return () => {
      frame.removeEventListener("load", sendTheme)
      window.removeEventListener("message", receive)
    }
  }, [appearance, prototypeUrl, previewUrl, frameRef, shellRef])

  const source = new URL(preview.input === prototypeUrl ? preview.url : prototypeUrl)
  if (previewUrl) {
    const proxy = new URL(previewUrl)
    source.protocol = proxy.protocol
    source.host = proxy.host
  }

  return {
    frameRef,
    frameKey,
    source: source.href,
    navigation: currentNavigation,
    address,
    replaceAddress,
    appearance,
    setAppearance,
    liveRoute,
    initialize,
    reportRoute,
    reload,
    reloadAddress,
    navigate,
    travel,
  }
}
