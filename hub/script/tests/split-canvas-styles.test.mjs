import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { splitCanvasStyles } from "../split-canvas-styles.mjs"

describe("splitCanvasStyles()", () => {
  it("splits nested rules in order and reassembles the exact stylesheet", () => {
    const nestedRules = "&:hover { color: blue; }".repeat(25_000)
    const first = `.first { color: red; @media (min-width: 1px) { ${nestedRules} } }`
    const second = `.second { color: green; @supports (display: grid) { ${nestedRules} } }`
    const css = first + second

    assert.ok(Buffer.byteLength(first) < 1_000_000)
    assert.ok(Buffer.byteLength(second) < 1_000_000)
    assert.ok(Buffer.byteLength(css) > 1_000_000)
    assert.deepEqual(splitCanvasStyles(css), [first, second])
  })

  it("measures multibyte CSS by bytes", () => {
    const first = `.first { content: "${"é".repeat(260_000)}"; }`
    const second = `.second { content: "${"é".repeat(260_000)}"; }`
    const css = first + second

    assert.ok(css.length < 1_000_000)
    assert.ok(Buffer.byteLength(css) > 1_000_000)

    const parts = splitCanvasStyles(css)
    assert.equal(parts.join(""), css)
    assert.ok(parts.every((part) => Buffer.byteLength(part) <= 1_000_000))
  })

  it("rejects a stylesheet with no safe boundary that fits both parts", () => {
    const css = `:root { --payload: "${"x".repeat(1_000_001)}"; }`

    assert.throws(() => splitCanvasStyles(css))
  })
})
