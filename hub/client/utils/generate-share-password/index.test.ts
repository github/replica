import { describe, expect, it } from "vitest"

import {
  generateSharePassword,
  generatedSharePasswordLength,
  sharePasswordAlphabet,
} from "."

describe("generateSharePassword()", () => {
  it("returns 20 characters from the alphabet without look-alike characters", () => {
    const passwords = Array.from({ length: 50 }, () => generateSharePassword())

    for (const password of passwords) {
      expect(password).toHaveLength(generatedSharePasswordLength)
      expect(password).toMatch(/^[A-HJ-NP-Za-km-z2-9]+$/)
    }
    expect(sharePasswordAlphabet).not.toMatch(/[0O1lI]/)
    expect(new Set(passwords).size).toBe(passwords.length)
  })

  it("discards random bytes that would favor the first characters", () => {
    // 57 symbols fit 4 times in 228 bytes; 228 to 255 would map to the first 28 symbols again.
    const batches = [
      [228, 255, 0, 56, 57],
      [113, 227, 240, 1, 2],
    ]
    const password = generateSharePassword(6, (bytes) => {
      bytes.fill(255)
      bytes.set(batches.shift()!)
      return bytes
    })

    expect(password).toBe(
      [0, 56, 0, 56, 56, 1].map((index) => sharePasswordAlphabet[index]).join(""),
    )
  })
})
