import { describe, expect, it } from "vitest"

import { createPreviewCookie } from "."

const expiresAt = new Date("2026-11-29T08:00:00.000Z")

describe("createPreviewCookie()", () => {
  it("uses a host-only cross-site cookie on a secure preview origin", () => {
    expect(createPreviewCookie({ value: "a b", expiresAt, secure: true })).toBe(
      "__Host-replica_preview=a%20b; Path=/; HttpOnly; SameSite=None; Secure; Expires=Sun, 29 Nov 2026 08:00:00 GMT",
    )
  })

  // Browsers drop SameSite=None cookies without Secure and refuse __Host- cookies over HTTP.
  it("uses a Lax cookie without the host prefix over plain HTTP", () => {
    expect(createPreviewCookie({ value: "a", expiresAt, secure: false })).toBe(
      "replica_preview=a; Path=/; HttpOnly; SameSite=Lax; Expires=Sun, 29 Nov 2026 08:00:00 GMT",
    )
  })
})
