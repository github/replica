import { describe, expect, it } from "vitest"

import { createProjectName } from "."

describe("createProjectName()", () => {
  it.each([
    ["the first nonempty trimmed line", "\n  \n  Compare builds  \nMore detail", "Compare builds"],
    ["a line of exactly 40 characters", "a".repeat(40), "a".repeat(40)],
    ["a word ending at character 40", `${"a".repeat(35)} bbbb cc`, `${"a".repeat(35)} bbbb`],
    ["the last whole word within the limit", `${"a".repeat(30)} ${"b".repeat(15)}`, "a".repeat(30)],
    ["code points rather than UTF-16 units", `${"😀".repeat(38)} x`, `${"😀".repeat(38)} x`],
    ["no name for a first word longer than the limit", `${"a".repeat(41)} short`, undefined],
    ["no name for a whitespace-only brief", " \n\t\n ", undefined],
  ])("returns %s", (_case, brief, name) => {
    expect(createProjectName(brief)).toBe(name)
  })
})
