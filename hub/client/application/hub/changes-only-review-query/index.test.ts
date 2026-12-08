import { describe, expect, it } from "vitest"

import { changesOnlyReviewQuery } from "."

const origin = "https://hub.example.test"
const page = "/repositories/1/prototypes/2"

function changes(current: string, next: string) {
  return changesOnlyReviewQuery(
    new URL(`${page}${current}`, origin),
    new URL(next.startsWith("/") ? next : `${page}${next}`, origin),
  )
}

describe("changesOnlyReviewQuery()", () => {
  it("accepts opening, switching, closing and filtering comments on the same page", () => {
    expect(changes("?build=3", "?build=3&comment=1")).toBe(true)
    expect(changes("?build=3&comment=1", "?comment=2&build=3")).toBe(true)
    expect(changes("?comment=2&notification=5&message=9", "?comment=4")).toBe(true)
    expect(changes("?comment=2&notification=5", "?comment=2&notification=5&commentPage=1")).toBe(
      true,
    )
  })

  it("reloads for other page state, another page, an unchanged URL, or a new Inbox target", () => {
    expect(changes("?comment=1", "?comment=1&build=2")).toBe(false)
    expect(changes("?comment=1&view=minimized", "?comment=2")).toBe(false)
    expect(changes("?comment=1", "/repositories/1/prototypes/3?comment=2")).toBe(false)
    expect(changes("?comment=1", "?comment=1")).toBe(false)
    expect(changes("?comment=1", "?comment=2&notification=5&message=2")).toBe(false)
    expect(changes("?comment=1&notification=4", "?comment=2&notification=5")).toBe(false)
    expect(changes("?notification=4&notification=4", "?notification=4&notification=5")).toBe(false)
  })
})
