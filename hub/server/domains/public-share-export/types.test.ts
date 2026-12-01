import { randomUUID } from "node:crypto"
import { describe, expect, it } from "vitest"

import { maximumDistFiles } from "../build-artifacts/constants"
import { publicShareManifestSchema } from "./types"

function manifest(changes: { mount?: string; entry?: string; fileCount?: number } = {}) {
  const file = { sha256: "a".repeat(64), size: 1 }
  return {
    version: 1,
    shareId: randomUUID(),
    mount: changes.mount ?? "/previews/github/901/1201/",
    entry: changes.entry ?? "/",
    files: Object.fromEntries(
      Array.from({ length: changes.fileCount ?? 1 }, (_, index) => [
        index ? `assets/chunk-${index}.js` : "index.html",
        file,
      ]),
    ),
  }
}

describe("publicShareManifestSchema", () => {
  it("accepts as many files as a Build may contain and refuses more", () => {
    expect(
      publicShareManifestSchema.safeParse(manifest({ fileCount: maximumDistFiles })).success,
    ).toBe(true)
    expect(
      publicShareManifestSchema.safeParse(manifest({ fileCount: maximumDistFiles + 1 })).success,
    ).toBe(false)
  })

  it.each([
    "/previews/github/901/1201",
    "/previews/github/0901/1201/",
    "/previews/github/901/1201/extra/",
    "/s/",
  ])("refuses the mount %j, which is not one Build's private prototype path", (mount) => {
    expect(publicShareManifestSchema.safeParse(manifest({ mount })).success).toBe(false)
  })

  it.each(["/%2e%2e/x", "//evil", "welcome"])(
    "refuses the entry %j, which Hub would not keep as a start page",
    (entry) => {
      expect(publicShareManifestSchema.safeParse(manifest({ entry })).success).toBe(false)
    },
  )
})
