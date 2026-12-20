import { getAreaAnchorGeometry } from "@utils/get-area-anchor-geometry"
import type { AnchorPoint, ReviewAnchor } from "@utils/review-anchor/types"

export function getSelectedAnchorPoint(anchor: ReviewAnchor | null): AnchorPoint | null {
  if (!anchor) return null

  const viewportRect = {
    x: anchor.rect.x - anchor.viewport.scrollX,
    y: anchor.rect.y - anchor.viewport.scrollY,
    width: anchor.rect.width,
    height: anchor.rect.height,
  }
  if (anchor.kind === "area") return getAreaAnchorGeometry(anchor, viewportRect).point

  return {
    x: viewportRect.x + viewportRect.width * anchor.elementOffset.x,
    y: viewportRect.y + viewportRect.height * anchor.elementOffset.y,
  }
}
