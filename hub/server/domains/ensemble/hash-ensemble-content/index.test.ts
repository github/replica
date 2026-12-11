import { describe, expect, it } from "vitest"

import { hashEnsembleContent } from "."

describe("hashEnsembleContent()", () => {
  it("returns a stable sha256 digest in lowercase hex", () => {
    const html = "<!doctype html><html><head></head><body><p>Ready</p></body></html>"

    expect(hashEnsembleContent(html)).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(hashEnsembleContent(html)).toBe(hashEnsembleContent(html))
  })

  it.each([
    ["one character", "<p>Ready</p>", "<p>Ready!</p>"],
    ["whitespace", "<p>Ready</p>", "<p>Ready </p>"],
    ["a non-ASCII character", "<p>café</p>", "<p>café</p>"],
  ])("changes when %s changes", (_case, before, after) => {
    expect(hashEnsembleContent(after)).not.toBe(hashEnsembleContent(before))
  })
})
