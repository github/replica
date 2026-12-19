import { createBrowserHistory, parseHref } from "@tanstack/history"

function withOuterSearch(route: string, search: string) {
  const [path = route, query = ""] = route.split(/\?(.*)/s)
  // Earlier navigation writes the merged query back into the route, so skip pairs it already has.
  const routePairs = new Set(query.split("&"))
  const outerPairs = search
    .slice(1)
    .split("&")
    .filter((pair) => pair && !routePairs.has(pair))
  return outerPairs.length ? `${path}?${[query, ...outerPairs].filter(Boolean).join("&")}` : route
}

export function createPrototypeHistory(win: Window = window) {
  return createBrowserHistory({
    window: win,
    parseLocation: () => {
      const [route = "/", ...fragments] = win.location.hash.split("#").slice(1)
      const href = route.startsWith("/")
        ? `${withOuterSearch(route, win.location.search)}${fragments.length ? `#${fragments.join("#")}` : ""}`
        : `/${win.location.search}${win.location.hash}`
      return parseHref(href, win.history.state)
    },
    createHref: (href) =>
      `${win.location.pathname}${win.location.search}${href.startsWith("/#") ? href.slice(1) : `#${href}`}`,
  })
}
