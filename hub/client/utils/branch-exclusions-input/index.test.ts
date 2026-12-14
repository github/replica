import { describe, expect, it } from "vitest"

import { branchExclusionsInput } from "."

describe("branchExclusionsInput()", () => {
  it("trims lines, ignores blank lines, and preserves case-sensitive prefixes", () => {
    expect(branchExclusionsInput("  fix/ \r\n\n Fix/\n docs/  ")).toEqual({
      prefixes: ["fix/", "Fix/", "docs/"],
      error: null,
    })
    expect(branchExclusionsInput(" \r\n\n")).toEqual({ prefixes: [], error: null })
  })

  it("accepts the prefix count and length limits but rejects exceeding either", () => {
    const prefixes = Array.from({ length: 50 }, (_, index) => `prefix-${index}/`)
    expect(branchExclusionsInput(prefixes.join("\n")).error).toBeNull()
    expect(branchExclusionsInput([...prefixes, "another/"].join("\n")).error).not.toBeNull()
    expect(branchExclusionsInput("a".repeat(100)).error).toBeNull()
    expect(branchExclusionsInput("a".repeat(101)).error).not.toBeNull()
  })

  it.each([
    "fix branch/",
    "fix/\tbranch",
    "fix/\u0000branch",
    "fix/\u007fbranch",
    "fix/\u0080branch",
  ])("rejects spaces and control characters in %j", (value) => {
    expect(branchExclusionsInput(value).error).not.toBeNull()
  })

  it("rejects duplicate prefixes after trimming", () => {
    expect(branchExclusionsInput("fix/\n fix/ ").error).not.toBeNull()
  })
})
