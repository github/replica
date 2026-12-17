import { describe, expect, it, vi } from "vitest"

import { createGitHubUserAuthenticationAdapter } from "."
import { GitHubProviderRequestError } from "../errors"

const publicConfiguration = {
  authorizationEndpoint: "https://github.com/login/oauth/authorize",
  callbackUri: "https://hub.example.test/api/auth/github/callback",
  clientId: "client-id",
  tokenEndpoint: "https://github.com/login/oauth/access_token",
  userEndpoint: "https://api.github.com/user",
}

function repositoryPermissions(overrides: Partial<Record<string, boolean>> = {}) {
  return {
    admin: false,
    maintain: false,
    pull: true,
    push: false,
    triage: false,
    ...overrides,
  }
}

describe("createGitHubUserAuthenticationAdapter()", () => {
  it("uses exact OAuth arguments and binds immutable identity to the numeric GitHub user ID", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: "provider-token", token_type: "bearer" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 123456,
            login: "octocat",
            name: "x".repeat(250),
            avatar_url: "https://avatars.example.test/octocat",
            email: "octocat@example.test",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      )
    const adapter = createGitHubUserAuthenticationAdapter({
      clientSecret: "client-secret",
      publicConfiguration,
      fetch: request,
    })

    expect(adapter.canonicalPublicConfiguration).toBe(
      '{"authorizationEndpoint":"https://github.com/login/oauth/authorize","callbackUri":"https://hub.example.test/api/auth/github/callback","clientId":"client-id","tokenEndpoint":"https://github.com/login/oauth/access_token","userEndpoint":"https://api.github.com/user"}',
    )
    const authorizationUrl = adapter.createAuthorizationUrl({
      callbackUri: publicConfiguration.callbackUri,
      codeChallenge: "c".repeat(43),
      freshAuthentication: false,
      nonce: "unused-by-github",
      state: "state-value",
    })
    const freshAuthorizationUrl = adapter.createAuthorizationUrl({
      callbackUri: publicConfiguration.callbackUri,
      codeChallenge: "c".repeat(43),
      freshAuthentication: true,
      nonce: "unused-by-github",
      state: "state-value",
    })
    expect(Object.fromEntries(authorizationUrl.searchParams)).toEqual({
      client_id: "client-id",
      redirect_uri: publicConfiguration.callbackUri,
      state: "state-value",
      code_challenge: "c".repeat(43),
      code_challenge_method: "S256",
    })
    expect(Object.fromEntries(freshAuthorizationUrl.searchParams)).toEqual({
      ...Object.fromEntries(authorizationUrl.searchParams),
      prompt: "select_account",
    })

    const evidence = await adapter.completeAuthenticationProof({
      callbackUri: publicConfiguration.callbackUri,
      code: "authorization-code",
      codeVerifier: "verifier-value",
      nonce: "unused-by-github",
    })

    expect(evidence).toEqual({
      identity: {
        provider: "github",
        issuer: "https://github.com",
        subject: "123456",
      },
      profile: {
        login: "octocat",
        name: "x".repeat(200),
      },
    })
    const tokenRequest = request.mock.calls[0]!
    expect(tokenRequest[0]).toBe(publicConfiguration.tokenEndpoint)
    expect(tokenRequest[1]).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: {
        accept: "application/json",
        "content-type": "application/x-www-form-urlencoded",
      },
    })
    expect(Object.fromEntries(tokenRequest[1]!.body as URLSearchParams)).toEqual({
      client_id: "client-id",
      client_secret: "client-secret",
      code: "authorization-code",
      code_verifier: "verifier-value",
      redirect_uri: publicConfiguration.callbackUri,
    })
    expect(request.mock.calls[1]?.[1]).toMatchObject({
      redirect: "error",
      headers: {
        accept: "application/vnd.github+json",
        authorization: "Bearer provider-token",
        "x-github-api-version": "2022-11-28",
      },
    })
    expect(JSON.stringify(evidence)).not.toMatch(
      /provider-token|client-secret|authorization-code|verifier-value/,
    )
  })

  it("returns repository-access evidence from the configured App installation", async () => {
    const request = mockSignInResponses(
      jsonResponse({
        total_count: 1,
        repositories: [
          {
            id: 42,
            full_name: "octo/prototypes",
            default_branch: "main",
            permissions: repositoryPermissions({ admin: true }),
          },
        ],
      }),
    )
    const adapter = createGitHubUserAuthenticationAdapter({
      clientSecret: "client-secret",
      fetch: request,
      installationId: 7,
      publicConfiguration,
    })

    const evidence = await adapter.completeAuthenticationProof(proofInput)

    expect(evidence).toMatchObject({
      providerAssignment: { assignmentSubject: "github_repository_access", role: "MEMBER" },
      repositoryAccess: [
        {
          accessLevel: "ADMIN",
          defaultBranch: "main",
          githubRepositoryId: 42,
          nameWithOwner: "octo/prototypes",
        },
      ],
    })
    expect(request.mock.calls[2]?.[0]).toBe(
      "https://api.github.com/user/installations/7/repositories?page=1&per_page=100",
    )
  })

  it("returns all readable repositories without retaining the GitHub user token", async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => ({
      id: index + 1,
      full_name: `octo/repo-${index + 1}`,
      default_branch: "main",
      permissions: repositoryPermissions(),
    }))
    const request = mockSignInResponses(
      jsonResponse({ total_count: 101, repositories: firstPage }),
      jsonResponse({
        total_count: 101,
        repositories: [
          {
            id: 101,
            full_name: "octo/repo-101",
            default_branch: "main",
            permissions: repositoryPermissions(),
          },
        ],
      }),
    )
    const adapter = createGitHubUserAuthenticationAdapter({
      clientSecret: "client-secret",
      fetch: request,
      installationId: 7,
      publicConfiguration,
    })

    const evidence = await adapter.completeAuthenticationProof(proofInput)

    expect(evidence.repositoryAccess).toHaveLength(101)
    expect(evidence.repositoryAccess?.[100]).toEqual({
      accessLevel: "READ",
      defaultBranch: "main",
      githubRepositoryId: 101,
      nameWithOwner: "octo/repo-101",
    })
    expect(request.mock.calls[3]?.[1]).toMatchObject({
      headers: { authorization: "Bearer provider-token" },
    })
    expect(JSON.stringify(evidence)).not.toMatch(/provider-token|client-secret/)
  })

  it("treats a hidden App installation as no repository access", async () => {
    const adapter = createGitHubUserAuthenticationAdapter({
      clientSecret: "client-secret",
      fetch: mockSignInResponses(new Response(null, { status: 404 })),
      installationId: 7,
      publicConfiguration,
    })

    await expect(adapter.completeAuthenticationProof(proofInput)).resolves.toMatchObject({
      providerAssignment: { role: null },
      repositoryAccess: [],
    })
  })

  it.each([404, 503])(
    "rejects a later-page %i rather than returning partial or empty access",
    async (status) => {
      const firstPage = Array.from({ length: 100 }, (_, index) => ({
        id: index + 1,
        full_name: `octo/repo-${index + 1}`,
        default_branch: "main",
        permissions: repositoryPermissions(),
      }))
      const request = mockSignInResponses(
        jsonResponse({ total_count: 101, repositories: firstPage }),
        new Response(null, { status }),
      )
      const adapter = createGitHubUserAuthenticationAdapter({
        clientSecret: "client-secret",
        fetch: request,
        installationId: 7,
        publicConfiguration,
      })

      await expect(adapter.completeAuthenticationProof(proofInput)).rejects.toBeInstanceOf(
        GitHubProviderRequestError,
      )
      expect(request).toHaveBeenCalledTimes(5)
      expect(request.mock.calls[4]?.[0]).toBe(revocationEndpoint)
    },
  )

  it.each(["short page", "changing total", "duplicate ID"] as const)(
    "rejects readable repository evidence with a %s",
    async (problem) => {
      const firstPage = Array.from({ length: 100 }, (_, index) => ({
        id: index + 1,
        full_name: `octo/repo-${index + 1}`,
        default_branch: "main",
        permissions: repositoryPermissions(),
      }))
      const pages =
        problem === "short page"
          ? [jsonResponse({ total_count: 101, repositories: firstPage.slice(0, 1) })]
          : [
              jsonResponse({ total_count: 101, repositories: firstPage }),
              jsonResponse({
                total_count: problem === "changing total" ? 102 : 101,
                repositories: [
                  {
                    id: problem === "duplicate ID" ? 1 : 101,
                    full_name: "octo/last",
                    default_branch: "main",
                    permissions: repositoryPermissions(),
                  },
                ],
              }),
            ]
      const request = mockSignInResponses(...pages)
      const adapter = createGitHubUserAuthenticationAdapter({
        clientSecret: "client-secret",
        fetch: request,
        installationId: 7,
        publicConfiguration,
      })

      await expect(adapter.completeAuthenticationProof(proofInput)).rejects.toBeInstanceOf(
        GitHubProviderRequestError,
      )
      expect(request).toHaveBeenCalledTimes(problem === "short page" ? 4 : 5)
    },
  )

  it("revokes the GitHub user token after reading identity and repository access", async () => {
    const request = mockSignInResponses(
      jsonResponse({ total_count: 0, repositories: [] }),
      new Response(null, { status: 204 }),
    )
    const logger = { warn: vi.fn() }
    const adapter = createGitHubUserAuthenticationAdapter({
      clientSecret: "client-secret",
      fetch: request,
      installationId: 7,
      logger,
      publicConfiguration,
    })

    await adapter.completeAuthenticationProof(proofInput)

    expect(request).toHaveBeenCalledTimes(4)
    const [url, init] = request.mock.calls[3]!
    expect(url).toBe(revocationEndpoint)
    expect(init).toMatchObject({
      method: "DELETE",
      redirect: "error",
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Basic ${Buffer.from("client-id:client-secret").toString("base64")}`,
        "x-github-api-version": "2022-11-28",
      },
    })
    expect(JSON.parse(init!.body as string)).toEqual({ access_token: "provider-token" })
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it.each([
    { outcome: "an error status", response: new Response(null, { status: 422 }), status: 422 },
    { outcome: "a network failure", response: null, status: null },
  ])(
    "completes sign-in and logs a redacted warning when revocation has $outcome",
    async ({ response, status }) => {
      const request = mockSignInResponses()
      if (response) request.mockResolvedValueOnce(response)
      else request.mockRejectedValueOnce(new Error("provider-token client-secret"))
      const logger = { warn: vi.fn() }
      const adapter = createGitHubUserAuthenticationAdapter({
        clientSecret: "client-secret",
        fetch: request,
        logger,
        publicConfiguration,
      })

      await expect(adapter.completeAuthenticationProof(proofInput)).resolves.toMatchObject({
        identity: { subject: "123456" },
      })
      expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
        { status },
        "GitHub user token revocation failed",
      )
      expect(JSON.stringify(logger.warn.mock.calls)).not.toMatch(/provider-token|client-secret/)
    },
  )

  it("rejects unknown public configuration and callback drift", () => {
    expect(() =>
      createGitHubUserAuthenticationAdapter({
        clientSecret: "secret",
        publicConfiguration: { ...publicConfiguration, scope: "user:email" },
      }),
    ).toThrow()
    const adapter = createGitHubUserAuthenticationAdapter({
      clientSecret: "secret",
      publicConfiguration,
    })
    expect(() =>
      adapter.createAuthorizationUrl({
        callbackUri: "https://attacker.example.test/callback",
        codeChallenge: "c".repeat(43),
        freshAuthentication: false,
        nonce: "unused-by-github",
        state: "state",
      }),
    ).toThrow("callback URI")
  })

  it.each([
    { length: 0, accepted: false },
    { length: 1, accepted: true },
    { length: 2_000, accepted: true },
    { length: 2_001, accepted: false },
  ])("enforces the client secret boundary at $length characters", ({ length, accepted }) => {
    const clientSecret = "s".repeat(length)
    if (accepted) {
      expect(() =>
        createGitHubUserAuthenticationAdapter({
          clientSecret,
          publicConfiguration,
        }),
      ).not.toThrow()
      return
    }

    let error: unknown
    try {
      createGitHubUserAuthenticationAdapter({ clientSecret, publicConfiguration })
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe(
      "GitHub client secret must be between 1 and 2000 characters.",
    )
    if (clientSecret) expect((error as Error).message).not.toContain(clientSecret)
  })

  it.each(["authorizationEndpoint", "tokenEndpoint", "userEndpoint"] as const)(
    "rejects a schema-valid unapproved %s",
    (endpoint) => {
      expect(() =>
        createGitHubUserAuthenticationAdapter({
          clientSecret: "secret",
          publicConfiguration: {
            ...publicConfiguration,
            [endpoint]: `https://github.example.test/${endpoint}`,
          },
        }),
      ).toThrow("GitHub authentication endpoints must use the approved github.com instance.")
    },
  )

  it.each(["token exchange", "current user"] as const)(
    "bounds a stalled %s request with a typed provider failure",
    async (stage) => {
      const aborted = AbortSignal.abort(new DOMException("timed out", "TimeoutError"))
      vi.spyOn(AbortSignal, "timeout").mockReturnValue(aborted)
      const request = vi.fn<typeof fetch>()
      if (stage === "current user") {
        request.mockResolvedValueOnce(
          new Response(JSON.stringify({ access_token: "provider-token", token_type: "bearer" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        )
      }
      request.mockImplementationOnce((_url, init) => {
        expect(init?.signal).toBe(aborted)
        return Promise.reject(new Error("request aborted", { cause: init?.signal?.reason }))
      })
      const adapter = createGitHubUserAuthenticationAdapter({
        clientSecret: "client-secret",
        publicConfiguration,
        fetch: request,
      })

      await expect(
        adapter.completeAuthenticationProof({
          callbackUri: publicConfiguration.callbackUri,
          code: "authorization-code",
          codeVerifier: "verifier-value",
          nonce: "unused-by-github",
        }),
      ).rejects.toBeInstanceOf(GitHubProviderRequestError)
      expect(request).toHaveBeenCalledTimes(stage === "token exchange" ? 1 : 3)
    },
  )
})

const revocationEndpoint = "https://api.github.com/applications/client-id/token"

const proofInput = {
  callbackUri: publicConfiguration.callbackUri,
  code: "authorization-code",
  codeVerifier: "verifier-value",
  nonce: "unused-by-github",
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  })
}

function mockSignInResponses(...responses: Response[]) {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(jsonResponse({ access_token: "provider-token", token_type: "bearer" }))
    .mockResolvedValueOnce(jsonResponse({ id: 123456, login: "octocat" }))
  for (const response of responses) request.mockResolvedValueOnce(response)
  return request
}
