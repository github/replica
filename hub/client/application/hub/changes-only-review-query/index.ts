import { reviewQuerySchema } from "../contracts"

/**
 * Reports a same-page navigation that changes only the review sidebar's URL state, such as
 * opening, closing or filtering comments. That state lives in the browser, so it never needs
 * Hub data reloaded. A newly added Inbox notification still does: its loader rechecks access.
 */
export function changesOnlyReviewQuery(currentUrl: URL, nextUrl: URL): boolean {
  if (currentUrl.pathname !== nextUrl.pathname || currentUrl.search === nextUrl.search) return false
  const notification = nextUrl.searchParams.get("notification")
  if (notification !== null && notification !== currentUrl.searchParams.get("notification"))
    return false
  return withoutReviewQuery(currentUrl) === withoutReviewQuery(nextUrl)
}

function withoutReviewQuery(url: URL) {
  const params = new URLSearchParams(url.search)
  for (const name of reviewQuerySchema.keyof().options) params.delete(name)
  params.sort()
  return params.toString()
}
