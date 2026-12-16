import { getAreaAnchorGeometry } from "@utils/get-area-anchor-geometry"
import type { AnchorPoint, ReviewAnchor } from "@utils/review-anchor/types"

/** Places a just-captured selection in the preview viewport it was captured from. */
export function getSelectionAnchorPoint(anchor: ReviewAnchor): AnchorPoint {
  const x = anchor.rect.x - anchor.viewport.scrollX
  const y = anchor.rect.y - anchor.viewport.scrollY

  if (anchor.kind === "element") {
    return {
      x: x + anchor.rect.width * anchor.elementOffset.x,
      y: y + anchor.rect.height * anchor.elementOffset.y,
    }
  }

  return getAreaAnchorGeometry(anchor, {
    x,
    y,
    width: anchor.rect.width,
    height: anchor.rect.height,
  }).point
}
