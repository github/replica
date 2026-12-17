import type { ReviewRoute } from "@utils/review-anchor/types"
import { previewLogicalPathname } from "@utils/preview-logical-pathname"

import { PRIVATE_PREVIEW_MOUNT } from "./constants"

/**
 * Compares saved and current review routes as prototype pages, ignoring where
 * the prototype is served. With a mount, only that mount is removed, so an
 * anchor from another Build's mount still differs. Without one, as in a local
 * preview, Hub's private-preview mount is removed from either route.
 */
export function reviewRoutesMatch(
  saved: ReviewRoute,
  current: ReviewRoute,
  mount?: string | null,
): boolean {
  return (
    pagePathname(saved.pathname, mount) === pagePathname(current.pathname, mount) &&
    saved.search === current.search &&
    saved.hash === current.hash
  )
}

function pagePathname(pathname: string, mount?: string | null) {
  if (mount) return previewLogicalPathname(pathname, mount)
  const match = PRIVATE_PREVIEW_MOUNT.exec(pathname)
  return match ? `/${pathname.slice(match[0].length)}` : pathname
}
