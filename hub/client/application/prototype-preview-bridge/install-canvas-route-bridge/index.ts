import {
  BROWSER_ROUTE_MESSAGE,
  BROWSER_ROUTE_REQUEST,
  BROWSER_ROUTE_VERSION,
  MAX_BROWSER_ROUTE_REPORT_LENGTH,
} from "@utils/prototype-canvas/browser-route"
import { controlsUrlLimit } from "@utils/prototype-controls-url/constants"
import { readPreviewApplicationQuery } from "@utils/read-preview-application-query"
import type { ReviewRoute } from "@utils/review-anchor/types"

export function installCanvasRouteBridge(origin: string) {
  let nonce: string | undefined
  let stopWatching: (() => void) | undefined

  function report() {
    if (!nonce) return

    const { pathname, search, hash } = window.location
    let route: ReviewRoute | null = null
    // Keep room for managed Options while bounding how much of the query is parsed.
    const managedQueryLimit = MAX_BROWSER_ROUTE_REPORT_LENGTH + controlsUrlLimit + "&rc=1".length
    if (pathname.length + search.length + hash.length <= managedQueryLimit) {
      const applicationQuery = readPreviewApplicationQuery(search)
      const applicationSearch = applicationQuery ? `?${applicationQuery}` : ""
      if (
        pathname.length + applicationSearch.length + hash.length <=
        MAX_BROWSER_ROUTE_REPORT_LENGTH
      )
        route = { pathname, search: applicationSearch, hash }
    }
    window.parent.postMessage(
      {
        type: BROWSER_ROUTE_MESSAGE,
        protocolVersion: BROWSER_ROUTE_VERSION,
        nonce,
        route,
      },
      origin,
    )
  }

  function observeHistory(method: "pushState" | "replaceState") {
    const descriptor = Object.getOwnPropertyDescriptor(window.history, method)
    const original = window.history[method].bind(window.history)
    function observed(this: History, ...args: Parameters<History["pushState"]>) {
      original(...args)
      report()
    }

    window.history[method] = observed
    return () => {
      if (window.history[method] !== observed) return
      if (descriptor) Object.defineProperty(window.history, method, descriptor)
      else Reflect.deleteProperty(window.history, method)
    }
  }

  function receive(event: MessageEvent<unknown>) {
    const { data } = event
    if (
      event.source !== window.parent ||
      event.origin !== origin ||
      !data ||
      typeof data !== "object" ||
      !("type" in data) ||
      data.type !== BROWSER_ROUTE_REQUEST ||
      !("nonce" in data) ||
      typeof data.nonce !== "string" ||
      data.nonce.length === 0 ||
      data.nonce.length > 100
    )
      return

    nonce = data.nonce
    if (!stopWatching) {
      const restorePush = observeHistory("pushState")
      const restoreReplace = observeHistory("replaceState")
      window.addEventListener("popstate", report)
      window.addEventListener("hashchange", report)
      stopWatching = () => {
        restorePush()
        restoreReplace()
        window.removeEventListener("popstate", report)
        window.removeEventListener("hashchange", report)
      }
    }
    report()
  }

  window.addEventListener("message", receive)
  return () => {
    nonce = undefined
    window.removeEventListener("message", receive)
    stopWatching?.()
  }
}
