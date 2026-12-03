import type { ReviewRoute } from "@utils/review-anchor/types"

export function resolvePreviewRouteAddress(address: string, route: ReviewRoute) {
  const previous = new URL(address)
  const next = new URL(previous.origin)
  next.pathname = route.pathname
  next.search = route.search
  next.hash = route.hash

  const overrides = [...previous.searchParams].filter(([key]) => key.startsWith("rc."))
  for (const url of [next, previous]) {
    for (const key of [...url.searchParams.keys()]) {
      if (key === "rc" || key.startsWith("rc.")) url.searchParams.delete(key)
    }
  }
  if (
    previous.pathname === next.pathname &&
    previous.searchParams.toString() === next.searchParams.toString() &&
    previous.hash === next.hash
  )
    return address

  for (const [key, value] of overrides) next.searchParams.append(key, value)
  return next.href
}
