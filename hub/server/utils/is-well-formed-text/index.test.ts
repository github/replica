import { describe, expect, it } from "vitest"

import { isWellFormedText } from "."

describe("isWellFormedText()", () => {
  it("accepts paired surrogates and rejects lone surrogates or NUL", () => {
    expect(isWellFormedText("Ship it 🚀")).toBe(true)
    expect(isWellFormedText("broken \uD83D")).toBe(false)
    expect(isWellFormedText("\uDE80 broken")).toBe(false)
    expect(isWellFormedText("nul\0")).toBe(false)
  })
})
