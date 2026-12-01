import { REVIEW_ROUTE_SCHEMA } from "@utils/review-anchor/schemas"
import type { ReviewRoute } from "@utils/review-anchor/types"

const UNSAFE_CHARACTER = /[\\\p{Cc}]/u

/** Allows only a same-preview path, inside the Build mount when the preview has one. */
export function isPreviewNavigationRoute(route: ReviewRoute, mount?: string | null): boolean {
  if (!REVIEW_ROUTE_SCHEMA.safeParse(route).success || route.pathname.startsWith("//")) return false
  const target = `${route.pathname}${route.search}${route.hash}`
  if (UNSAFE_CHARACTER.test(target)) return false
  const base = "https://preview.invalid"
  const url = URL.parse(target, base)
  if (!url || url.origin !== base || /^\/__replica(?:\/|$)/i.test(url.pathname)) return false
  return !mount || url.pathname === mount.slice(0, -1) || url.pathname.startsWith(mount)
}
