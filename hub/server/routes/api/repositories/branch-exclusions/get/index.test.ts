import { once } from "node:events"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { describe, expect, it, vi } from "vitest"

import { createApp } from "../../../../../create-app"
import { createLogger } from "../../../../../integrations/pino/create-logger"
import type { CurrentSessionDependencies } from "../../../auth/types"
import type { ProductRouteDependencies } from "../../../product/types"
import type { BranchExclusionsRouteDependencies } from "../types"

function dependencies() {
  const viewer = {
    membershipId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    externalIdentityId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    provider: "github",
    sessionProvider: "github",
    login: "mona",
    name: "Mona",
    role: "MEMBER" as const,
  }
  const restore = vi.fn<CurrentSessionDependencies["restore"]>().mockResolvedValue(viewer)
  const branchExclusions = {
    checkRateLimit: vi
      .fn<BranchExclusionsRouteDependencies["checkRateLimit"]>()
      .mockResolvedValue(true),
    authorizeAdministration: vi
      .fn<BranchExclusionsRouteDependencies["authorizeAdministration"]>()
      .mockResolvedValue(true),
    read: vi.fn<BranchExclusionsRouteDependencies["read"]>().mockResolvedValue({
      repository: {
        id: "11111111-1111-4111-8111-111111111111",
        nameWithOwner: "team/alpha",
        defaultBranch: "main",
      },
      prefixes: ["fix/"],
      revision: "a".repeat(64),
      configText: '{"version":1,"hub":{"excludedBranches":["fix/"]}}',
      workflow: { state: "unknown", detail: "Check the selected Build workflow." },
      permissions: { state: "available", detail: "Writes are available." },
    }),
    propose: vi.fn<BranchExclusionsRouteDependencies["propose"]>().mockResolvedValue({
      state: "created",
      message: "Review and merge the pull request.",
      pullRequestUrl: "https://github.com/team/alpha/pull/12",
    }),
  }
  const product: ProductRouteDependencies = {
    branchExclusions,
    isRepositoryVisible: vi.fn(),
    listRepositories: vi.fn(),
    findRepositoryIndex: vi.fn(),
    findRepositoryAuthors: vi.fn(),
    editPrototypeMetadata: vi.fn(),
    readPrototypeWithIntroduction: vi.fn(),
    findPrototypeDetail: vi.fn(),
    findBuildPreviewTarget: vi.fn(),
  }
  return { viewer, restore, branchExclusions, product }
}

async function serve(
  setup: ReturnType<typeof dependencies>,
  operation: (base: string) => Promise<void>,
) {
  const server = createServer(
    createApp({
      logger: createLogger({ level: "silent" }),
      authentication: {
        currentSession: { restore: setup.restore },
        signOut: {
          applicationOrigin: "https://hub.example.test",
          secureCookie: true,
          end: vi.fn(),
        },
      },
      product: setup.product,
    }),
  )
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  try {
    await operation(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()))
    })
  }
}

describe("branch exclusions API", () => {
  it.each([
    { method: "GET", operation: "branch-exclusions-read" as const },
    { method: "POST", operation: "branch-exclusions-propose" as const },
  ])(
    "rate-limits $method before reading settings or restoring a session",
    async ({ method, operation }) => {
      const setup = dependencies()
      setup.branchExclusions.checkRateLimit.mockResolvedValue(false)
      await serve(setup, async (base) => {
        const result = await fetch(
          `${base}/api/repositories/11111111-1111-4111-8111-111111111111/branch-exclusions`,
          {
            method,
            headers: {
              cookie: "__Host-hub_session=synthetic-session",
              origin: "https://hub.example.test",
              "content-type": "application/json",
            },
            ...(method === "POST" ? { body: "{invalid json" } : {}),
          },
        )

        expect(result.status).toBe(429)
        expect(result.headers.get("retry-after")).toBe("60")
      })
      expect(setup.branchExclusions.checkRateLimit).toHaveBeenCalledWith(
        operation,
        expect.stringMatching(/^[0-9a-f]{64}$/),
      )
      expect(setup.restore).not.toHaveBeenCalled()
      expect(setup.branchExclusions.read).not.toHaveBeenCalled()
      expect(setup.branchExclusions.propose).not.toHaveBeenCalled()
    },
  )

  it.each([
    { method: "GET", limit: 30 },
    { method: "POST", limit: 5 },
  ])("rate-limits $method requests per process", async ({ method, limit }) => {
    const setup = dependencies()
    await serve(setup, async (base) => {
      const path = `${base}/api/repositories/11111111-1111-4111-8111-111111111111/branch-exclusions`
      const headers = {
        cookie: "__Host-hub_session=synthetic-session",
        origin: "https://hub.example.test",
        "content-type": "application/json",
      }
      let result: Response | undefined
      for (let request = 0; request <= limit; request++) {
        result = await fetch(path, {
          method,
          headers,
          ...(method === "POST"
            ? { body: JSON.stringify({ prefixes: [], revision: "a".repeat(64) }) }
            : {}),
        })
      }

      expect(result?.status).toBe(429)
      expect(result?.headers.get("retry-after")).toBe("60")
    })
    expect(setup.branchExclusions.checkRateLimit).toHaveBeenCalledTimes(limit)
  })

  it("does not read repository settings without a live session", async () => {
    const setup = dependencies()
    setup.restore.mockResolvedValue(null)
    await serve(setup, async (base) => {
      const result = await fetch(
        `${base}/api/repositories/11111111-1111-4111-8111-111111111111/branch-exclusions`,
        { headers: { cookie: "__Host-hub_session=expired-session" } },
      )

      expect(result.status).toBe(401)
    })
    expect(setup.branchExclusions.authorizeAdministration).not.toHaveBeenCalled()
    expect(setup.branchExclusions.read).not.toHaveBeenCalled()
  })

  it("requires repository administration rather than Hub administration alone for reads and proposals", async () => {
    const setup = dependencies()
    setup.restore.mockResolvedValue({ ...setup.viewer, role: "ADMINISTRATOR" })
    setup.branchExclusions.authorizeAdministration.mockResolvedValue(false)
    await serve(setup, async (base) => {
      const path = `${base}/api/repositories/11111111-1111-4111-8111-111111111111/branch-exclusions`
      const headers = {
        cookie: "__Host-hub_session=synthetic-session",
        origin: "https://hub.example.test",
        "content-type": "application/json",
      }

      expect((await fetch(path, { headers })).status).toBe(403)
      expect(
        (
          await fetch(path, {
            method: "POST",
            headers,
            body: JSON.stringify({ prefixes: [], revision: "a".repeat(64) }),
          })
        ).status,
      ).toBe(403)
    })
    expect(setup.branchExclusions.read).not.toHaveBeenCalled()
    expect(setup.branchExclusions.propose).not.toHaveBeenCalled()
  })

  it("reports an authorization infrastructure failure before a proposal starts", async () => {
    const setup = dependencies()
    setup.branchExclusions.authorizeAdministration.mockRejectedValue(
      new Error("Database unavailable."),
    )
    await serve(setup, async (base) => {
      const result = await fetch(
        `${base}/api/repositories/11111111-1111-4111-8111-111111111111/branch-exclusions`,
        {
          method: "POST",
          headers: {
            cookie: "__Host-hub_session=synthetic-session",
            origin: "https://hub.example.test",
            "content-type": "application/json",
          },
          body: JSON.stringify({ prefixes: [], revision: "a".repeat(64) }),
        },
      )

      expect(result.status).toBe(503)
      expect(await result.json()).toMatchObject({ code: "proposal_not_started" })
    })
    expect(setup.branchExclusions.propose).not.toHaveBeenCalled()
  })

  it("reads settings for a repository administrator without creating a proposal", async () => {
    const setup = dependencies()
    await serve(setup, async (base) => {
      const result = await fetch(
        `${base}/api/repositories/11111111-1111-4111-8111-111111111111/branch-exclusions`,
        { headers: { cookie: "__Host-hub_session=synthetic-session" } },
      )

      expect(result.status).toBe(200)
      expect(await result.json()).toMatchObject({
        prefixes: ["fix/"],
        permissions: { state: "available" },
      })
    })
    expect(setup.branchExclusions.read).toHaveBeenCalledExactlyOnceWith(
      "11111111-1111-4111-8111-111111111111",
    )
    expect(setup.branchExclusions.propose).not.toHaveBeenCalled()
  })

  it("discards settings when repository administration is revoked during the read", async () => {
    const setup = dependencies()
    setup.branchExclusions.read.mockImplementation(() => {
      setup.branchExclusions.authorizeAdministration.mockResolvedValue(false)
      return Promise.resolve({
        repository: {
          id: "11111111-1111-4111-8111-111111111111",
          nameWithOwner: "team/private",
          defaultBranch: "main",
        },
        prefixes: [],
        revision: "a".repeat(64),
        configText: '{"version":1}',
        permissions: { state: "available", detail: "Allowed." },
        workflow: { state: "unknown", detail: "Check the workflow." },
      })
    })
    await serve(setup, async (base) => {
      const result = await fetch(
        `${base}/api/repositories/11111111-1111-4111-8111-111111111111/branch-exclusions`,
        { headers: { cookie: "__Host-hub_session=synthetic-session" } },
      )

      expect(result.status).toBe(403)
      expect(await result.text()).not.toContain("team/private")
    })
  })

  it("checks the request origin before parsing case-insensitive route aliases", async () => {
    const setup = dependencies()
    await serve(setup, async (base) => {
      const result = await fetch(
        `${base}/API/Repositories/11111111-1111-4111-8111-111111111111/Branch-Exclusions/`,
        {
          method: "POST",
          headers: {
            cookie: "__Host-hub_session=synthetic-session",
            origin: "https://unrelated.example.test",
            "content-type": "application/json",
          },
          body: "{invalid json",
        },
      )
      expect(result.status).toBe(403)
    })
    expect(setup.restore).not.toHaveBeenCalled()
    expect(setup.branchExclusions.propose).not.toHaveBeenCalled()
  })

  it("passes the exact validated proposal and a fresh authorization guard to the domain", async () => {
    const setup = dependencies()
    setup.branchExclusions.propose.mockImplementation(async (_id, _input, authorize) => {
      setup.branchExclusions.authorizeAdministration.mockResolvedValue(false)
      await authorize()
      throw new Error("Authorization should prevent reaching the write.")
    })
    await serve(setup, async (base) => {
      const input = { prefixes: [], revision: "a".repeat(64) }
      const result = await fetch(
        `${base}/api/repositories/11111111-1111-4111-8111-111111111111/branch-exclusions`,
        {
          method: "POST",
          headers: {
            cookie: "__Host-hub_session=synthetic-session",
            origin: "https://hub.example.test",
            "content-type": "application/json",
          },
          body: JSON.stringify(input),
        },
      )
      expect(result.status).toBe(403)
      expect(setup.branchExclusions.propose).toHaveBeenCalledExactlyOnceWith(
        "11111111-1111-4111-8111-111111111111",
        input,
        expect.any(Function),
        setup.viewer.membershipId,
      )
    })
  })

  it.each([
    { prefixes: ["fix/", "fix/"], revision: "a".repeat(64) },
    { prefixes: ["bad prefix"], revision: "a".repeat(64) },
    { prefixes: [], revision: "" },
  ])("rejects malformed proposal input before invoking the domain: %j", async (input) => {
    const setup = dependencies()
    await serve(setup, async (base) => {
      const result = await fetch(
        `${base}/api/repositories/11111111-1111-4111-8111-111111111111/branch-exclusions`,
        {
          method: "POST",
          headers: {
            cookie: "__Host-hub_session=synthetic-session",
            origin: "https://hub.example.test",
            "content-type": "application/json",
          },
          body: JSON.stringify(input),
        },
      )
      expect(result.status).toBe(422)
    })
    expect(setup.branchExclusions.propose).not.toHaveBeenCalled()
  })
})
