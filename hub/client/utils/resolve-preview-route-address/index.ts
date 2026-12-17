import { readPreviewApplicationQuery } from "@utils/read-preview-application-query"
import type { ReviewRoute } from "@utils/review-anchor/types"

export function resolvePreviewRouteAddress(
  address: string,
  route: ReviewRoute,
  {
    overrides,
    compareRawQuery = false,
  }: { overrides?: URLSearchParams; compareRawQuery?: boolean } = {},
) {
  const previous = new URL(address)
  const next = new URL(previous.origin)
  next.pathname = route.pathname
  next.search = route.search
  next.hash = route.hash

  const search = readPreviewApplicationQuery(next.search)
  if (!overrides && previous.pathname === next.pathname && previous.hash === next.hash) {
    const previousSearch = readPreviewApplicationQuery(previous.search)
    if (
      compareRawQuery
        ? previousSearch === search
        : new URLSearchParams(previousSearch).toString() === new URLSearchParams(search).toString()
    )
      return address
  }

  const controlQuery = new URLSearchParams(
    [...(overrides ?? previous.searchParams)].filter(([key]) => key.startsWith("rc.")),
  )
  next.search = [search, controlQuery.toString()].filter(Boolean).join("&")
  return next.href
}
