import { matchRoutes } from "react-router"
import type { RouteObject, UNSAFE_AssetsManifest } from "react-router"

declare global {
  interface Window {
    __reactRouterManifest?: UNSAFE_AssetsManifest
  }
}

type ManifestRoute = NonNullable<UNSAFE_AssetsManifest["routes"][string]>

function toRouteObjects(routes: ManifestRoute[], parentId?: string): RouteObject[] {
  return routes
    .filter((route) => route.parentId === parentId)
    .map((route) =>
      route.index
        ? { id: route.id, path: route.path, index: true }
        : {
            id: route.id,
            path: route.path,
            caseSensitive: route.caseSensitive,
            children: toRouteObjects(routes, route.id),
          },
    )
}

function preloadStylesheet(href: string) {
  return new Promise<void>((resolve) => {
    const link = document.createElement("link")
    link.rel = "preload"
    link.as = "style"
    link.href = href
    function done() {
      link.remove()
      resolve()
    }
    link.onload = done
    link.onerror = done
    document.head.append(link)
  })
}

/**
 * Loads the destination's route stylesheets before a client navigation commits.
 * React Router removes a route's stylesheets when it is left, and does not preload
 * them again when a route with a clientLoader is revisited, so the page would paint
 * before its styles applied.
 */
export async function preloadRouteStyles(
  pathname: string,
  manifest = window.__reactRouterManifest,
): Promise<void> {
  if (!manifest) return
  const routes = Object.values(manifest.routes).filter((route) => route !== undefined)
  const matches = matchRoutes(toRouteObjects(routes), pathname) ?? []
  const attached = new Set(
    [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].map((link) =>
      link.getAttribute("href"),
    ),
  )
  const hrefs = new Set(
    matches.flatMap(({ route }) => (route.id ? (manifest.routes[route.id]?.css ?? []) : [])),
  )
  await Promise.all([...hrefs].filter((href) => !attached.has(href)).map(preloadStylesheet))
}
