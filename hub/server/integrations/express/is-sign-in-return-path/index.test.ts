import { describe, expect, it } from "vitest"

import { isSignInReturnPath } from "."

describe("isSignInReturnPath()", () => {
  it.each([
    "/repositories/2001/prototypes/new?template=default&brief=hello%20world",
    "/canvas/pair/ABCDEF1234",
    "/agents/approve/7c9e6679-7425-40de-944b-e07fc1f90ae7",
    "/settings/notifications",
    "/apis-overview",
  ])("accepts the Hub page %s", (path) => {
    expect(isSignInReturnPath(path)).toBe(true)
  })

  it.each([
    ["an external URL", "https://outside.example/repositories"],
    ["a protocol-relative URL", "//outside.example/repositories"],
    ["a backslash", "/\\outside.example/repositories"],
    ["a control character", "/repositories\n"],
    ["a space", "/repositories?brief=hello world"],
    ["a relative path", "repositories/2001"],
    ["a fragment", "/repositories#top"],
    ["a dot segment", "/repositories/../api/workspace"],
    ["an API path", "/api/workspace"],
    ["an uppercase API path", "/API/workspace"],
    ["a preview authorization path", "/__replica/authorize?token=1"],
    ["an agent server path", "/mcp/repositories/2001"],
    ["an oversized path", `/repositories?brief=${"a".repeat(1_024)}`],
    ["a non-string value", ["/repositories"]],
  ])("rejects %s", (_description, value) => {
    expect(isSignInReturnPath(value)).toBe(false)
  })
})
