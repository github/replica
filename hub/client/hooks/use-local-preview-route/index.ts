import { useEffect, useEffectEvent } from "react"

import {
  BROWSER_ROUTE_MESSAGE,
  BROWSER_ROUTE_REQUEST,
  BROWSER_ROUTE_VERSION,
} from "@utils/prototype-canvas/browser-route"

import { PREVIEW_ROUTE_SCHEMA } from "./constants"
import type { Props } from "./types"

export function useLocalPreviewRoute({ frameRef, previewUrl, onRouteChange }: Props) {
  const report = useEffectEvent(onRouteChange)
  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return

    const origin = new URL(previewUrl).origin
    let nonce = crypto.randomUUID()
    let lastRoute: string | null = ""
    function requestRoute() {
      frame?.contentWindow?.postMessage({ type: BROWSER_ROUTE_REQUEST, nonce }, origin)
    }
    function loaded() {
      nonce = crypto.randomUUID()
      lastRoute = ""
      requestRoute()
    }
    function receive(event: MessageEvent<unknown>) {
      const data = event.data
      if (
        event.source !== frame?.contentWindow ||
        event.origin !== origin ||
        !data ||
        typeof data !== "object" ||
        !("nonce" in data) ||
        data.nonce !== nonce ||
        !("type" in data) ||
        data.type !== BROWSER_ROUTE_MESSAGE ||
        !("protocolVersion" in data) ||
        data.protocolVersion !== BROWSER_ROUTE_VERSION ||
        !("route" in data)
      )
        return

      if (data.route === null) {
        if (lastRoute !== null) {
          lastRoute = null
          report(null)
        }
        return
      }

      const route = PREVIEW_ROUTE_SCHEMA.safeParse(data.route)
      if (!route.success) return
      const { pathname, search, hash } = route.data
      const address = pathname + search + hash
      if (address === lastRoute) return
      lastRoute = address
      report(route.data)
    }

    window.addEventListener("message", receive)
    frame.addEventListener("load", loaded)
    requestRoute()
    const interval = window.setInterval(requestRoute, 1_000)
    return () => {
      window.removeEventListener("message", receive)
      frame.removeEventListener("load", loaded)
      window.clearInterval(interval)
    }
  }, [frameRef, previewUrl])
}
