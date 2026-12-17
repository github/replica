import { describe, expect, it } from "vitest"

import { isAllowedAgentRedirectUri } from "."

describe("isAllowedAgentRedirectUri()", () => {
  it.each([
    "https://insiders.vscode.dev/redirect",
    "https://vscode.dev/redirect",
    "http://127.0.0.1/",
    "http://127.0.0.1:33418/",
    "http://localhost:3118/callback",
    "http://[::1]:8787/callback",
    "github-app://oauth/callback",
    "cursor://anysphere.cursor-mcp/oauth/callback",
  ])("allows %s", (uri) => {
    expect(isAllowedAgentRedirectUri(uri)).toBe(true)
  })

  it.each([
    "javascript:alert(1)",
    "data:text/html,hello",
    "file:///etc/passwd",
    "vscode://callback",
    "http://hub.example.com/callback",
    "http://localhost.example.com/callback",
    "https://agent.example.com/callback#fragment",
    "not a url",
  ])("rejects %s", (uri) => {
    expect(isAllowedAgentRedirectUri(uri)).toBe(false)
  })
})
