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
  it("registers clients whose redirect URIs the policy allows", async () => {
    const redirectUris = ["https://vscode.dev/redirect", "http://127.0.0.1:50595/"]
    const { result } = register(redirectUris)

    expect(await result).toMatchObject({ redirect_uris: redirectUris })
  })

  it("rejects a client with any disallowed redirect URI without saving it", async () => {
    const { registerClient, result } = register([
      "http://127.0.0.1/callback",
      "javascript:alert(1)",
    ])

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
