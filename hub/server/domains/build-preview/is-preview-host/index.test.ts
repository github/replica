import { describe, expect, it } from "vitest"

import { isPreviewHost } from "."

describe("isPreviewHost()", () => {
  it.each([
    ["preview.example.net", true],
    ["other.preview.example.net", true],
    ["A.B.Preview.Example.Net:8443", true],
    ["hub.example.net", false],
    ["notpreview.example.net", false],
    ["preview.example.net.evil.test", false],
    [undefined, false],
  ])("classifies %s", (host, expected) => {
    expect(isPreviewHost(host, "https://preview.example.net")).toBe(expected)
  })
})
