import { describe, expect, it } from "vitest"

import { toArtifactFileName } from "."

describe("toArtifactFileName()", () => {
  it("keeps keys as filenames on Linux and for lowercase keys elsewhere", () => {
    expect(toArtifactFileName("Key_A-1", "linux")).toBe("Key_A-1")
    expect(toArtifactFileName("gha-0123abcd_seed", "darwin")).toBe("gha-0123abcd_seed")
  })

  it("gives keys that differ only by case distinct lowercase filenames elsewhere", () => {
    const keys = ["key", "Key", "kEy", "KEY", "A".repeat(128)]
    const names = keys.map((key) => toArtifactFileName(key, "darwin"))

    expect(names.slice(0, 4)).toEqual(["key", "key.1", "key.2", "key.7"])
    expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(keys.length)
    expect(names.every((name) => name === name.toLowerCase() && name.length <= 255)).toBe(true)
  })
})
