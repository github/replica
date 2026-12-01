import type { ShareLinkSummary } from "../../../../domains/public-sharing/types.ts"

/** Adds an export link's public address, status and password flag; legacy links get none. */
export function presentShareLinkExport(link: ShareLinkSummary, publicShareOrigin?: string) {
  if (link.backend !== "export") return {}
  return {
    ...(publicShareOrigin ? { url: new URL(`/s/${link.publicId}`, publicShareOrigin).href } : {}),
    exportStatus: link.exportStatus,
    hasPassword: link.hasPassword,
  }
}
