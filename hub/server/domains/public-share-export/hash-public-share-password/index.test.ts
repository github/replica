import { describe, expect, it } from "vitest"

import { verifyPublicSharePassword } from "../verify-public-share-password"
import { hashPublicSharePassword } from "."

describe("hashPublicSharePassword()", () => {
  it("accepts a password of exactly 16 characters, counting each character once", async () => {
    const password = "pässwör🙂pässwör🙂"
    await expect(
      verifyPublicSharePassword(password, await hashPublicSharePassword(password)),
    ).resolves.toBe(true)
  })

  // The emoji and combining-mark cases have 16 UTF-16 units but fewer than 16 characters; the last
  // exceeds the 256-byte maximum.
  it.each(["", "fifteen-chars15", "pässwö🙂pässwö🙂", "a\u0308".repeat(8), "a".repeat(257)])(
    "refuses the password %j",
    async (password) => {
      await expect(hashPublicSharePassword(password)).rejects.toThrow("at least 16 characters")
    },
  )
})
