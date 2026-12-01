import { describe, expect, it } from "vitest"

import { inlinePreviewMount } from "."

const shellPath = "/api/private-preview/inline/2001/4001/00000000-0000-4000-8000-000000000003"

describe("inlinePreviewMount()", () => {
  it("reads the Build mount only from an inline shell on this Hub origin", () => {
    expect(inlinePreviewMount(`${window.location.origin}${shellPath}?route=%2Fcheckout`)).toBe(
      "/previews/github/2001/4001/",
    )
    expect(inlinePreviewMount(`https://hub.example.test${shellPath}`)).toBeNull()
    expect(inlinePreviewMount(`${window.location.origin}${shellPath}/grant`)).toBeNull()
    expect(inlinePreviewMount(shellPath)).toBeNull()
    expect(inlinePreviewMount(undefined)).toBeNull()
  })
})
