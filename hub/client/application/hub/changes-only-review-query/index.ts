import { reviewQuerySchema } from "../contracts"

/**
 * Reports a same-page navigation that changes only the review sidebar's URL state, such as
 * opening, closing or filtering comments. That state lives in the browser, so it never needs
 * Hub data reloaded. A newly added Inbox notification still does: its loader rechecks access.
 */
export function changesOnlyReviewQuery(currentUrl: URL, nextUrl: URL): boolean {
  if (currentUrl.pathname !== nextUrl.pathname || currentUrl.search === nextUrl.search) return false
  // The screen reads the last repeated value, so compare every value rather than the first.
  const notifications = nextUrl.searchParams.getAll("notification")
  if (
    notifications.length > 0 &&
    notifications.join("&") !== currentUrl.searchParams.getAll("notification").join("&")
  )
    return false
  return withoutReviewQuery(currentUrl) === withoutReviewQuery(nextUrl)
}

function withoutReviewQuery(url: URL) {
  const params = new URLSearchParams(url.search)
  for (const name of reviewQuerySchema.keyof().options) params.delete(name)
  params.sort()
  return params.toString()
}
