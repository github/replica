import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { validateOutputPath } from "./index.mjs"

describe("validateOutputPath()", () => {
  it("accepts paths up to the length Hub can store and rejects longer paths", () => {
    const directory = Array.from({ length: 9 }, (_, index) => String(index).repeat(200)).join("/")
    const longest = `${directory}/${"a".repeat(234)}`
    const tooLong = `${directory}/${"b".repeat(235)}`

    assert.doesNotThrow(() => validateOutputPath(longest, new Map(), 20))
    assert.throws(
      () => validateOutputPath(tooLong, new Map(), 20),
      new Error(`Build output path must be at most 2043 bytes for Hub: ${tooLong} has 2044 bytes.`),
    )
  })
})
