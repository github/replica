import { describe, expect, it } from "vitest"

import { branchExclusionsInputSchema } from "../../../server/domains/repository-settings/schemas"

import { branchPrefixError } from "."

describe("branchPrefixError()", () => {
  it("keeps raw-prefix validation consistent with the separate proposal boundary", () => {
    const prefixes = [
      "fix",
      "@",
      "@/",
      "release./",
      "feature/x.lock",
      "feature/x.lock/",
      "feature//",
      "feature/.hidden/",
      "feature@{x",
      "bad\u0080prefix",
      "-feature",
    ]

    for (const prefix of prefixes) {
      const proposal = branchExclusionsInputSchema.safeParse({
        prefixes: [prefix],
        revision: "a".repeat(64),
      })

      expect(proposal.success, prefix).toBe(branchPrefixError(prefix) === null)
    }
  })

  it.each(["fix", "fix/", "@", "@/", "release./", "feature/x.lock", "a".repeat(100)])(
    "accepts a raw prefix that can start a valid Git branch: %j",
    (prefix) => {
      expect(branchPrefixError(prefix)).toBeNull()
    },
  )

  it.each([
    "",
    "/feature",
    "-feature",
    "feature//",
    "feature..x",
    "feature@{x",
    ".feature/",
    "feature/.hidden",
    "feature/x.lock/",
    "feature/x.lock/next",
    "bad prefix",
    "bad\u0080prefix",
    "bad~prefix",
    "bad^prefix",
    "bad:prefix",
    "bad?prefix",
    "bad*prefix",
    "bad[prefix",
    "bad\\prefix",
    "a".repeat(101),
  ])("rejects a raw prefix that cannot start a valid Git branch: %j", (prefix) => {
    expect(branchPrefixError(prefix)).not.toBeNull()
  })
})
