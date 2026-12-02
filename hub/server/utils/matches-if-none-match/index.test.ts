import { describe, expect, it } from "vitest"

import { matchesIfNoneMatch } from "."

describe("matchesIfNoneMatch()", () => {
  it.each([
    ['"a"', true],
    ['W/"a"', true],
    ['"b", "a"', true],
    ["*", true],
    ['"b"', false],
    ['"ab"', false],
    ['"a,b"', false],
    ['"b,*,c"', false],
    ['"b", *', false],
    [undefined, false],
  ])("compares %s with the entity tag", (header, expected) => {
    expect(matchesIfNoneMatch(header, '"a"')).toBe(expected)
  })
})
