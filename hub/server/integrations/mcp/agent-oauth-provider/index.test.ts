import { describe, expect, it, vi } from "vitest"

import { agentOAuthProvider } from "."
import type { AgentOAuthService } from "./types"

function register(redirectUris: string[]) {
  const registerClient = vi.fn((client: { id: string }) => Promise.resolve({ id: client.id }))
  const provider = agentOAuthProvider({ registerClient } as unknown as AgentOAuthService)
  return {
    registerClient,
    result: provider.clientsStore.registerClient!({ redirect_uris: redirectUris }),
  }
}

describe("agentOAuthProvider()", () => {
  it("registers the redirect URIs that coding agents send", async () => {
    const redirectUris = [
      "https://insiders.vscode.dev/redirect",
      "https://vscode.dev/redirect",
      "http://127.0.0.1/",
      "http://127.0.0.1:33418/",
      "http://localhost:3118/callback",
      "http://[::1]:8787/callback",
      "http://127.0.0.1:50595/",
      "github-app://oauth/callback",
      "cursor://anysphere.cursor-mcp/oauth/callback",
    ]
    const { result } = register(redirectUris)

    expect(await result).toMatchObject({ redirect_uris: redirectUris })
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
  ])("rejects %s without saving the client", async (redirectUri) => {
    const { registerClient, result } = register(["http://127.0.0.1/callback", redirectUri])

    await expect(result).rejects.toMatchObject({ errorCode: "invalid_redirect_uri" })
    expect(registerClient).not.toHaveBeenCalled()
  })

  it("offers stored clients only the redirect URIs the current policy allows", async () => {
    const getClient = vi.fn(() =>
      Promise.resolve({
        id: "00000000-0000-4000-8000-000000000001",
        name: "Earlier agent",
        redirectUris: ["http://hub.example.com/callback", "http://127.0.0.1/callback"],
      }),
    )
    const provider = agentOAuthProvider({ getClient } as unknown as AgentOAuthService)

    expect(
      await provider.clientsStore.getClient("00000000-0000-4000-8000-000000000001"),
    ).toMatchObject({ redirect_uris: ["http://127.0.0.1/callback"] })
  })
})
