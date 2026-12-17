import type { ShareLinkSummary } from "../../../../domains/public-sharing/types.ts"
import type { CanvasShareLink } from "../contracts.ts"

/**
 * Presents a share link to a viewer who can list links, and so may revoke any that isn't already
 * revoking. An export's reader address is unknown while exports are off; it never had a Hub one.
 */
export function presentCanvasShareLink(
  link: ShareLinkSummary,
  origins: { application: string; publicShare?: string },
): CanvasShareLink {
  const url =
    link.backend !== "export"
      ? new URL(`/shared/${link.publicId}`, origins.application).href
      : origins.publicShare
        ? new URL(`/s/${link.publicId}`, origins.publicShare).href
        : null
  return {
    id: link.publicId,
    url,
    buildNumber: link.buildNumber,
    label: link.label,
    expiresAt: link.expiresAt.toISOString(),
    createdAt: link.createdAt.toISOString(),
    createdBy: { login: link.createdByLogin, name: null },
    viewerCanRevoke: link.exportStatus !== "revoking",
    status: !link.exportStatus || link.exportStatus === "ready" ? "active" : link.exportStatus,
    hasPassword: link.hasPassword,
  }
}
