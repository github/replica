import { describe, expect, it } from "vitest"

import { branchExclusionsInput } from "."

describe("branchExclusionsInput()", () => {
  it("splits new batches on commas and whitespace, appends slashes, and preserves case", () => {
    expect(branchExclusionsInput("  fix, chore/\nDocs\tfeature/x \r\n")).toEqual({
      prefixes: ["fix/", "chore/", "Docs/", "feature/x/"],
      error: null,
    })
    expect(branchExclusionsInput(" , \r\n\t", ["existing"])).toEqual({
      prefixes: [],
      error: null,
    })
  })

  it("returns only new entries without normalizing saved bare prefixes", () => {
    const saved = ["fix", "@", "release./", "feature/x.lock"]

    expect(branchExclusionsInput("fix/ docs", saved)).toEqual({
      prefixes: ["fix/", "docs/"],
      error: null,
    })
    expect(saved).toEqual(["fix", "@", "release./", "feature/x.lock"])
  })

  it.each([
    { value: "docs, bad//prefix", existing: [] },
    { value: "docs, docs/", existing: [] },
    { value: "docs, fix", existing: ["fix/"] },
    { value: "docs, feature/x.lock", existing: [] },
  ])("reports an invalid or duplicate batch: $value", ({ value, existing }) => {
    const result = branchExclusionsInput(value, existing)

    expect(result.error).not.toBeNull()
  })

  it("counts existing rows and the normalized trailing slash toward the limits", () => {
    const existing = Array.from({ length: 49 }, (_, index) => `prefix-${index}/`)

    expect(branchExclusionsInput("last", existing)).toEqual({
      prefixes: ["last/"],
      error: null,
    })
    expect(branchExclusionsInput("last, excess", existing).error).not.toBeNull()
    expect(branchExclusionsInput("a".repeat(99)).error).toBeNull()
    expect(branchExclusionsInput("a".repeat(100)).error).not.toBeNull()
  })
})
