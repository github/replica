import { generateKeyPairSync } from "node:crypto"
import { describe, expect, it, vi } from "vitest"

import { deferred } from "../../../../test/ws/deferred"
import { GitHubProviderRequestError } from "../errors"

import { createReviewDirectory } from "."

const installationTokenPath = "/app/installations/17/access_tokens"
const repositoryPath = "/repositories/42"
const repositoryNodeId = "R_synthetic"
const oldPermissionPath = "/repos/sandbox/renamed/collaborators/old-login/permission"
const permissionPath = "/repos/sandbox/renamed/collaborators/reviewer/permission"

function signal() {
  let resolve!: () => void
  const promise = new Promise<void>((complete) => (resolve = complete))
  return { promise, resolve }
}

function directoryWith(
  responseFor: (path: string, options?: RequestInit) => Response | Promise<Response>,
  nodeId?: string,
) {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
  const request = vi.fn<typeof fetch>((input, options) => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.pathname === installationTokenPath) {
      expect(options?.body).toBe(JSON.stringify({ repository_ids: [42] }))
      return Promise.resolve(
        Response.json({
          token: "synthetic",
          expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
        }),
      )
    }
    if (url.pathname !== "/graphql") {
      expect(options?.method ?? (input instanceof Request ? input.method : "GET")).toBe("GET")
    }
    if (url.pathname === repositoryPath) {
      return Promise.resolve(
        Response.json({ id: 42, full_name: "sandbox/renamed", node_id: nodeId }),
      )
    }
    return Promise.resolve(responseFor(url.pathname, options))
  })
  return {
    directory: createReviewDirectory({ appId: "16", installationId: "17", privateKey }, request),
    request,
  }
}

function collaboratorPage(
  nodes: ({
    id: string
    login: string
    name?: string
  } | null)[],
  endCursor: string | null = null,
) {
  return {
    node: {
      id: repositoryNodeId,
      collaborators: {
        nodes,
        pageInfo: { endCursor, hasNextPage: endCursor !== null },
      },
    },
  }
}

function searchDirectoryWith(
  responseFor: (options?: RequestInit) => Response,
  profileFor?: (login: string) => Response,
) {
  return directoryWith((path, options) => {
    if (path.startsWith("/users/") && profileFor) {
      expect(options?.method).toBe("GET")
      expect(new Headers(options?.headers).get("authorization")).toBe("Bearer synthetic")
      return profileFor(path.slice("/users/".length))
    }
    expect(path).toBe("/graphql")
    expect(options?.method).toBe("POST")
    expect(new Headers(options?.headers).get("authorization")).toBe("Bearer synthetic")
    return responseFor(options)
  }, repositoryNodeId)
}

function graphqlRequestBody(options?: RequestInit) {
  if (typeof options?.body !== "string") throw new Error("Expected a JSON request body.")
  const body: unknown = JSON.parse(options.body)
  if (!body || typeof body !== "object" || !("query" in body) || typeof body.query !== "string") {
    throw new Error("Expected a GraphQL query.")
  }
  return body
}

it("pages through scoped GitHub search results for unique logins and stops at twenty matches", async () => {
  const first = {
    id: "U_opaque_account_node",
    numericId: Number.MAX_SAFE_INTEGER,
    login: "Mona-reviewer",
    avatarUrl: "https://avatars.example.com/mona",
  }
  const next = Array.from({ length: 22 }, (_, index) => ({
    id: `U_test_cursor_${index}`,
    numericId: index + 1,
    login: `mona-${index + 1}`,
    avatarUrl: null,
  }))
  const cursor = "next-collaborators"
  const pages = [
    {
      after: null,
      data: collaboratorPage(
        [
          first,
          { id: "U_display_name_match", login: "only-name-matches", name: "Mona" },
          { id: "U_stale_account", login: "mona-reassigned" },
          null,
        ],
        cursor,
      ),
    },
    {
      after: cursor,
      data: collaboratorPage([first, ...next], "unused-cursor"),
    },
  ]
  const { directory } = searchDirectoryWith(
    (options) => {
      const page = pages.shift()
      if (!page) throw new Error("GitHub was queried after the search had enough matches.")
      const body = graphqlRequestBody(options)
      expect(body.query).toMatch(/collaborators\s*\([^)]*\bquery:\s*\$query/)
      expect(body.query).not.toContain("mona")
      expect(body.query).toMatch(/nodes\s*\{\s*id\s+login\s*\}/)
      expect(body.query).not.toMatch(/databaseId/i)
      expect(body).toMatchObject({
        variables: { repositoryId: repositoryNodeId, query: "mona", after: page.after },
      })
      return Response.json({ data: page.data })
    },
    (login) => {
      if (login === "mona-reassigned")
        return Response.json({ id: 200, node_id: "U_another-user", login })
      const profile = [first, ...next].find((candidate) => candidate.login === login)
      if (!profile) throw new Error(`Unexpected account lookup: ${login}`)
      return Response.json({
        id: profile.numericId,
        node_id: profile.id,
        login,
        avatar_url: profile.avatarUrl,
      })
    },
  )
  const matches = await directory.search(42n, "mona")
  expect(matches).toEqual(
    [first, ...next.slice(0, 19)].map(({ numericId, login, avatarUrl }) => ({
      githubId: numericId,
      login,
      avatarUrl,
    })),
  )
  expect(pages).toHaveLength(0)
})

it("returns the matches already found at the page limit", async () => {
  let page = 0
  const { directory } = searchDirectoryWith(
    (options) => {
      expect(graphqlRequestBody(options)).toMatchObject({
        variables: {
          repositoryId: repositoryNodeId,
          query: null,
          after: page ? `cursor-${page}` : null,
        },
      })
      page += 1
      const nodes =
        page === 1 || page === 20 ? [{ id: `U_${page}`, login: `reviewer-${page}` }] : []
      return Response.json({ data: collaboratorPage(nodes, `cursor-${page}`) })
    },
    (login) => {
      const id = Number(login.split("-").at(-1))
      return Response.json({ id, node_id: `U_${id}`, login })
    },
  )

  const matches = await directory.search(42n, "")
  expect(matches.map(({ login }) => login)).toEqual(["reviewer-1", "reviewer-20"])
  expect(page).toBe(20)
})

it.each([
  {
    failure: "partial GraphQL errors",
    body: {
      data: collaboratorPage([{ id: "U_review_user", login: "reviewer" }]),
      errors: [{ message: "Collaborators are unavailable." }],
    },
  },
  { failure: "an unavailable repository", body: { data: { node: null } } },
  {
    failure: "an unrelated repository",
    body: { data: { node: { ...collaboratorPage([]).node, id: "R_unrelated" } } },
  },
])("rejects HTTP 200 with $failure", async ({ body }) => {
  const { directory } = searchDirectoryWith(() => Response.json(body))
  await expect(directory.search(42n, "reviewer")).rejects.toBeInstanceOf(GitHubProviderRequestError)
})

it("uses the immutable repository ID when checking a collaborator after a rename", async () => {
  const { directory, request } = directoryWith((path) => {
    switch (path) {
      case "/user/501":
        return Response.json({ id: 501, login: "reviewer" })
      case permissionPath:
        return Response.json({ user: { id: 501 }, permission: "read" })
      default:
        throw new Error(`Unexpected request: ${path}`)
    }
  })
  await expect(directory.find(42n, "old-login", 501)).resolves.toMatchObject({
    githubId: 501,
    login: "reviewer",
  })
  request.mockImplementationOnce(() =>
    Promise.resolve(Response.json({ id: 99, full_name: "sandbox/renamed" })),
  )
  request.mockClear()
  await expect(directory.find(42n, "reviewer", 501)).resolves.toBeNull()
  expect(request).toHaveBeenCalledTimes(1)
})

it("cancels a token request when its last caller aborts", async () => {
  const { directory, request } = searchDirectoryWith(() =>
    Response.json({ data: collaboratorPage([]) }),
  )
  const started = deferred<AbortSignal>()
  request.mockImplementationOnce(async (_input, options) => {
    const signal = options?.signal
    if (!signal) throw new Error("Missing provider signal")
    started.resolve(signal)
    await new Promise<void>((resolve) =>
      signal.addEventListener("abort", () => resolve(), { once: true }),
    )
    signal.throwIfAborted()
    throw new Error("Expected cancellation")
  })

  const controller = new AbortController()
  const search = directory.search(42n, "mona", controller.signal)
  const rejected = expect(search).rejects.toThrow()
  const signal = await started.promise
  controller.abort()
  await rejected
  expect(signal.aborted).toBe(true)
  expect(request).toHaveBeenCalledTimes(1)
  await expect(directory.search(42n, "mona")).resolves.toEqual([])
})

it("keeps a shared token request running for another caller", async () => {
  const { directory, request } = searchDirectoryWith(() =>
    Response.json({ data: collaboratorPage([]) }),
  )
  const started = deferred<AbortSignal>()
  const token = deferred<Response>()
  request.mockImplementationOnce((_input, options) => {
    const signal = options?.signal
    if (!signal) return Promise.reject(new Error("Missing provider signal"))
    started.resolve(signal)
    return token.promise
  })

  const controller = new AbortController()
  const cancelled = directory.search(42n, "mona", controller.signal)
  const rejected = expect(cancelled).rejects.toThrow()
  const signal = await started.promise
  const active = directory.search(42n, "mona")
  controller.abort()
  await rejected
  expect(signal.aborted).toBe(false)
  token.resolve(
    Response.json({
      token: "synthetic",
      expires_at: new Date(Date.now() + 600_000).toISOString(),
    }),
  )
  await expect(active).resolves.toEqual([])
  expect(
    request.mock.calls.filter(
      ([input]) =>
        new URL(input instanceof Request ? input.url : input).pathname === installationTokenPath,
    ),
  ).toHaveLength(1)
})

describe("createReviewDirectory()", () => {
  it.each(["reviewer_enterprise", `${"r".repeat(34)}_corp`])(
    "resolves managed account %s by numeric identity and live repository permission",
    async (login) => {
      const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
      const request = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          Response.json({
            token: "synthetic",
            expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
          }),
        )
        .mockResolvedValueOnce(Response.json({ id: 42, full_name: "sandbox/renamed" }))
        .mockResolvedValueOnce(Response.json({ id: 501, login }))
        .mockResolvedValueOnce(Response.json({ user: { id: 501 }, permission: "read" }))
      const directory = createReviewDirectory(
        { appId: "16", installationId: "17", privateKey },
        request,
      )

      await expect(directory.find(42n, "old-login", 501)).resolves.toEqual({
        githubId: 501,
        login,
        avatarUrl: null,
      })
      expect(
        request.mock.calls.map(
          ([input]) => new URL(input instanceof Request ? input.url : input).pathname,
        ),
      ).toEqual([
        "/app/installations/17/access_tokens",
        "/repositories/42",
        "/user/501",
        `/repos/sandbox/renamed/collaborators/${login}/permission`,
      ])
      expect(request.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ repository_ids: [42] }))
    },
  )

  it.each([
    {
      reason: "a different profile identity",
      profileId: 502,
      collaboratorId: 501,
      permission: "read",
    },
    {
      reason: "a different collaborator identity",
      profileId: 501,
      collaboratorId: 502,
      permission: "read",
    },
    { reason: "no repository permission", profileId: 501, collaboratorId: 501, permission: "none" },
  ])("denies a managed account with $reason", async ({ profileId, collaboratorId, permission }) => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          token: "synthetic",
          expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
        }),
      )
      .mockResolvedValueOnce(Response.json({ id: 42, full_name: "sandbox/private" }))
      .mockResolvedValueOnce(Response.json({ id: profileId, login: "reviewer_enterprise" }))
      .mockResolvedValueOnce(Response.json({ user: { id: collaboratorId }, permission }))
    const directory = createReviewDirectory(
      { appId: "16", installationId: "17", privateKey },
      request,
    )

    await expect(directory.find(42n, "reviewer_enterprise", 501)).resolves.toBeNull()
  })

  it("reports an unavailable collaborator directory instead of an empty search", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          token: "synthetic",
          expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ id: 42, full_name: "sandbox/private", node_id: repositoryNodeId }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
    const directory = createReviewDirectory(
      { appId: "16", installationId: "17", privateKey },
      request,
    )

    await expect(directory.search(42n, "reviewer_enterprise")).rejects.toBeInstanceOf(
      GitHubProviderRequestError,
    )
  })
})

it.each(["reviewer", "reviewer_enterprise", `${"r".repeat(34)}_corp`])(
  "shares only pending verification for the same repository and GitHub user with login %s",
  async (login) => {
    let startVerification!: () => void
    let finishVerification!: () => void
    const verifying = new Promise<void>((resolve) => (startVerification = resolve))
    const pending = new Promise<void>((resolve) => (finishVerification = resolve))
    let permission = "read"
    const { directory, request } = directoryWith((path) => {
      switch (path) {
        case `/repos/sandbox/renamed/collaborators/${login}/permission`:
          startVerification()
          return pending.then(() => Response.json({ user: { id: 501 }, permission }))
        case oldPermissionPath:
          return new Response(null, { status: 404 })
        case "/user/501":
          return Response.json({ id: 501, login })
        default:
          throw new Error(`Unexpected request: ${path}`)
      }
    })
    const first = directory.canRead(42n, login, 501)
    try {
      await Promise.race([verifying, first])
      const concurrent = directory.canRead(42n, "old-login", 501)
      finishVerification()
      await expect(Promise.all([first, concurrent])).resolves.toEqual([true, true])
    } finally {
      finishVerification()
    }
    const requests = request.mock.calls
      .map(([input]) => new URL(input instanceof Request ? input.url : input).pathname)
      .filter((path) => path !== installationTokenPath)
    expect(requests).toEqual([
      repositoryPath,
      `/repos/sandbox/renamed/collaborators/${login}/permission`,
    ])

    permission = "none"
    await expect(directory.canRead(42n, login, 501)).resolves.toBe(false)
  },
)

it.each([
  ["has no permission record", null],
  ["belongs to another account", 502],
])("uses the current GitHub login when the old login %s", async (_case, oldOwner) => {
  let currentOwner = 501
  const { directory } = directoryWith((path) => {
    switch (path) {
      case oldPermissionPath:
        return oldOwner === null
          ? new Response(null, { status: 404 })
          : Response.json({ user: { id: oldOwner }, permission: "admin" })
      case "/user/501":
        return Response.json({ id: 501, login: "reviewer_enterprise" })
      case "/repos/sandbox/renamed/collaborators/reviewer_enterprise/permission":
        return Response.json({ user: { id: currentOwner }, permission: "read" })
      default:
        throw new Error(`Unexpected request: ${path}`)
    }
  })
  await expect(directory.canRead(42n, "old-login", 501)).resolves.toBe(true)
  currentOwner = 502
  await expect(directory.canRead(42n, "old-login", 501)).resolves.toBe(false)
})

it.each(["reviewer", "old-login"])(
  "reports an explicit identity-matched denial for session login %s",
  async (login) => {
    const denied = vi.fn<() => Promise<void>>().mockResolvedValue()
    const { directory } = directoryWith((path) => {
      if (path === oldPermissionPath) return new Response(null, { status: 404 })
      if (path === "/user/501") return Response.json({ id: 501, login: "reviewer" })
      if (path === permissionPath) return Response.json({ user: { id: 501 }, permission: "none" })
      throw new Error(`Unexpected request: ${path}`)
    })

    await expect(directory.canRead(42n, login, 501, undefined, denied)).resolves.toBe(false)
    expect(denied).toHaveBeenCalledOnce()
  },
)

it.each([
  { reason: "a missing permission record", response: () => new Response(null, { status: 404 }) },
  {
    reason: "a missing collaborator identity",
    response: () => Response.json({ user: null, permission: "none" }),
  },
  {
    reason: "a reused login",
    response: () => Response.json({ user: { id: 502 }, permission: "none" }),
  },
  {
    reason: "an allowed collaborator",
    response: () => Response.json({ user: { id: 501 }, permission: "read" }),
  },
])("does not report destructive denial for $reason", async ({ response, reason }) => {
  const denied = vi.fn<() => Promise<void>>().mockResolvedValue()
  const { directory } = directoryWith((path) => {
    if (path === permissionPath) return response()
    if (path === "/user/501") return Response.json({ id: 501, login: "reviewer" })
    throw new Error(`Unexpected request: ${path}`)
  })

  await expect(directory.canRead(42n, "reviewer", 501, undefined, denied)).resolves.toBe(
    reason === "an allowed collaborator",
  )
  expect(denied).not.toHaveBeenCalled()
})

it("does not report destructive denial when GitHub is unavailable", async () => {
  const denied = vi.fn<() => Promise<void>>().mockResolvedValue()
  const { directory } = directoryWith(() => new Response(null, { status: 503 }))

  await expect(directory.canRead(42n, "reviewer", 501, undefined, denied)).rejects.toBeInstanceOf(
    GitHubProviderRequestError,
  )
  expect(denied).not.toHaveBeenCalled()
})

it("shares a pending denial but runs only the callbacks of callers that were not canceled", async () => {
  const started = signal()
  const release = signal()
  const { directory, request } = directoryWith(async (path) => {
    if (path !== permissionPath) throw new Error(`Unexpected request: ${path}`)
    started.resolve()
    await release.promise
    return Response.json({ user: { id: 501 }, permission: "none" })
  })
  const canceled = new AbortController()
  const canceledDenied = vi.fn<() => Promise<void>>().mockResolvedValue()
  const firstDenied = vi.fn<() => Promise<void>>().mockResolvedValue()
  const secondDenied = vi.fn<() => Promise<void>>().mockResolvedValue()
  const first = directory.canRead(42n, "reviewer", 501, undefined, firstDenied)
  await started.promise
  const second = directory.canRead(42n, "reviewer", 501, undefined, secondDenied)
  const withdrawn = directory.canRead(42n, "reviewer", 501, canceled.signal, canceledDenied)
  const rejected = expect(withdrawn).rejects.toThrow()
  canceled.abort()
  release.resolve()

  await rejected
  await expect(Promise.all([first, second])).resolves.toEqual([false, false])
  expect(firstDenied).toHaveBeenCalledOnce()
  expect(secondDenied).toHaveBeenCalledOnce()
  expect(canceledDenied).not.toHaveBeenCalled()
  expect(
    request.mock.calls.filter(
      ([input]) =>
        new URL(input instanceof Request ? input.url : input).pathname === permissionPath,
    ),
  ).toHaveLength(1)
})

it("does not share pending permission evidence across authority revisions", async () => {
  const started = signal()
  const release = signal()
  let permissionReads = 0
  const { directory } = directoryWith(async (path) => {
    if (path !== permissionPath) throw new Error(`Unexpected request: ${path}`)
    permissionReads++
    if (permissionReads === 1) {
      started.resolve()
      await release.promise
      return Response.json({ user: { id: 501 }, permission: "none" })
    }
    return Response.json({ user: { id: 501 }, permission: "read" })
  })

  const stale = directory.canRead(42n, "reviewer", 501, undefined, undefined, "1:1")
  await started.promise
  const current = directory.canRead(42n, "reviewer", 501, undefined, undefined, "2:1")
  release.resolve()

  await expect(Promise.all([stale, current])).resolves.toEqual([false, true])
})
