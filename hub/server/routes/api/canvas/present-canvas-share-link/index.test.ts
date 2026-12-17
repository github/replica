import { describe, expect, it } from "vitest"

import type { ShareLinkSummary } from "../../../../domains/public-sharing/types"

import { presentCanvasShareLink } from "."

const link: ShareLinkSummary = {
  id: "link",
  publicId: "8c1c1f53-34d2-4a8e-9f2f-0a5f3f1f9a10",
  prototypeId: "prototype",
  buildId: "build",
  buildNumber: 1,
  label: "Review",
  createdByLogin: "mona",
  createdAt: new Date("2026-12-01T00:00:00Z"),
  expiresAt: new Date("2026-12-08T00:00:00Z"),
  revokedAt: null,
  backend: "export",
  exportStatus: "ready",
  hasPassword: false,
}
const application = "https://hub.example"

describe("presentCanvasShareLink()", () => {
  it("addresses export links at the public reader and other links at Hub", () => {
    const publicShare = "https://share.example"
    expect(presentCanvasShareLink(link, { application, publicShare }).url).toBe(
      `${publicShare}/s/${link.publicId}`,
    )
    expect(
      presentCanvasShareLink({ ...link, backend: "legacy", exportStatus: null }, { application })
        .url,
    ).toBe(`${application}/shared/${link.publicId}`)
  })

  it("gives an export no address while exports are off, and no revoke action once revoking", () => {
    expect(
      presentCanvasShareLink({ ...link, exportStatus: "revoking" }, { application }),
    ).toMatchObject({ url: null, status: "revoking", viewerCanRevoke: false })
  })
})
