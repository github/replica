import { describe, expect, it } from "vitest"

import { verifyPublicSharePassword } from "../verify-public-share-password"
import { hashPublicSharePassword } from "."

describe("hashPublicSharePassword()", () => {
  it("accepts a password of exactly 8 characters, counting each character once", async () => {
    const password = "pässwör🙂"
    await expect(
      verifyPublicSharePassword(password, await hashPublicSharePassword(password)),
    ).resolves.toBe(true)
  })

  // The emoji and combining-mark cases have 8 UTF-16 units but fewer than 8 characters; the last
  // exceeds the 256-byte maximum.
  it.each(["", "seven77", "pässwö🙂", "a\u0308".repeat(4), "a".repeat(257)])(
    "refuses the password %j",
    async (password) => {
      await expect(hashPublicSharePassword(password)).rejects.toThrow("at least 8 characters")
    },
  )
})
