import { describe, expect, it } from "vitest"

import { summarizeError } from "."

describe("summarizeError()", () => {
  it("keeps the name, code, and stack frames without the message", () => {
    const error = Object.assign(new Error("Bearer ra_secret\nsecond line"), { code: "P2002" })

    const summary = summarizeError(error)

    expect(summary).toMatchObject({ name: "Error", code: "P2002" })
    expect("stack" in summary && summary.stack).toMatch(/^\s+at /)
    expect(JSON.stringify(summary)).not.toContain("ra_secret")
    expect(JSON.stringify(summary)).not.toContain("second line")
  })

  it("omits a stack that does not start with the error's own header", () => {
    const error = new Error("safe")
    error.stack = "Error: private token rar_secret\n    at handler (index.ts:1:1)"

    expect(summarizeError(error)).toEqual({ name: "Error", stack: "[OMITTED]" })
  })

  it("keeps only frame lines after the error's own header", () => {
    const error = new Error("safe")
    error.stack = "Error: safe\nprivate token rar_secret\n    at handler (index.ts:1:1)"

    expect(summarizeError(error)).toEqual({
      name: "Error",
      stack: "    at handler (index.ts:1:1)",
    })
  })

  it("names only the type of a thrown value that is not an error", () => {
    expect(summarizeError("ra_secret")).toEqual({ type: "string" })
  })
})
