import { describe, expect, it } from "vitest"

import { readIsoMicroseconds } from "."

describe("readIsoMicroseconds()", () => {
  it("keeps microseconds and applies the offset", () => {
    expect(readIsoMicroseconds("1970-01-01T00:00:01.000500Z")).toBe(1_000_500n)
    expect(readIsoMicroseconds("1970-01-01T01:00:00+01:00")).toBe(0n)
    expect(readIsoMicroseconds("1970-01-01T00:00:00.5Z")).toBe(500_000n)
  })
})
