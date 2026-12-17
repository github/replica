import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import express from "express"
import { describe, expect, it, vi, type Mock } from "vitest"

import type { CurrentSessionDependencies } from "../../../../auth/types"
import type { ProductRouteDependencies } from "../../../../product/types"
import type { PublicSharingRouteDependencies } from "../../../../public-sharing/types"
import { PublicSharingError } from "../../../../../../domains/public-sharing/errors"
import type { HostedSharingApproval } from "../../../../../../domains/public-sharing/types"
import { GitHubProviderRequestError } from "../../../../../../integrations/github/errors"
import { get } from "."

type Hosted = NonNullable<PublicSharingRouteDependencies["hosted"]>
const externalIdentityId = randomUUID()
const approval = { identity: { id: externalIdentityId } } as HostedSharingApproval

function prototypeDetail() {
  const repositoryId = randomUUID()
  const prototypeId = randomUUID()
  return {
    repository: { id: repositoryId, nameWithOwner: "team/design", defaultBranch: "main" },
    prototype: {
      id: prototypeId,
      repositoryId,
      name: "Checkout",
      branchName: "prototype/checkout",
      description: null,
      startPage: "/",
      startPageImported: false,
      authorLogin: null,
      authorName: null,
      authorProvider: null,
      canEdit: false,
      latestBuild: null,
      builds: [],
    },
    selectedBuild: null,
  }
}

/** Exercises response preparation without replacing it with a prebuilt JSON body. */
async function withDetailRoute(
  operation: (
    url: string,
    readIntroduction: Mock<ProductRouteDependencies["readPrototypeWithIntroduction"]>,
    visibility: Mock<ProductRouteDependencies["isRepositoryVisible"]>,
    detail: ReturnType<typeof prototypeDetail>,
    restore: Mock<CurrentSessionDependencies["restore"]>,
  ) => Promise<void>,
  {
    provider = "github",
    hosted,
    capabilities,
  }: {
    provider?: string
    hosted?: Hosted
    capabilities?: Pick<
      ProductRouteDependencies,
      "canDeletePrototype" | "getVerifiedRepositoryPermission"
    >
  } = {},
) {
  const detail = prototypeDetail()
  const readIntroduction = vi.fn<ProductRouteDependencies["readPrototypeWithIntroduction"]>(
    (_input, prepare) => Promise.resolve(prepare(detail, true)),
  )
  const visibility = vi
    .fn<ProductRouteDependencies["isRepositoryVisible"]>()
    .mockResolvedValue(true)
  const product: ProductRouteDependencies = {
    isRepositoryVisible: visibility,
    getRepositoryPermission: vi.fn().mockResolvedValue("read"),
    listRepositories: vi.fn(),
    findRepositoryIndex: vi.fn(),
    findRepositoryAuthors: vi.fn(),
    editPrototypeMetadata: vi.fn(),
    findBuildPreviewTarget: vi.fn(),
    findPrototypeDetail: vi.fn().mockResolvedValue(detail),
    readPrototypeWithIntroduction: readIntroduction,
    ...capabilities,
  }
  const restore = vi.fn<CurrentSessionDependencies["restore"]>().mockResolvedValue({
    membershipId: randomUUID(),
    userId: randomUUID(),
    provider,
    sessionProvider: provider,
    login: "viewer",
    name: null,
    role: "MEMBER",
    externalIdentityId,
  })
  const app = express()
  app.get("/repositories/:repositoryId/prototypes/:prototypeId", get({ restore }, product, hosted))
  const server = createServer(app)
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  try {
    const { port } = server.address() as AddressInfo
    await operation(
      `http://127.0.0.1:${port}/repositories/${detail.repository.id}/prototypes/${detail.prototype.id}`,
      readIntroduction,
      visibility,
      detail,
      restore,
    )
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()))
    })
  }
}

describe("get()", () => {
  it.each(["github", "entra"])(
    "allows a visible %s reader to start a session from a prototype",
    async (provider) => {
      await withDetailRoute(
        async (url) => {
          const response = await fetch(url, { headers: { cookie: "hub_session=member-session" } })
          expect(response.status).toBe(200)
          expect(await response.json()).toMatchObject({ canBranch: true })
        },
        { provider },
      )
    },
  )

  it("reports a visibility failure rather than returning a prototype with kickoff silently disabled", async () => {
    await withDetailRoute(async (url, _readIntroduction, visibility) => {
      visibility.mockRejectedValue(new GitHubProviderRequestError())
      const response = await fetch(url, { headers: { cookie: "hub_session=member-session" } })
      expect(response.status).toBe(503)
      expect((await response.json()) as unknown).toHaveProperty("error")
    })
  })

  it("keeps editing available when preparing the first introduction response", async () => {
    await withDetailRoute(async (url) => {
      const response = await fetch(url, {
        headers: { cookie: "hub_session=member-session", "if-none-match": "*" },
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        prototype: { canEdit: true },
        showPrototypeInfo: true,
      })
    })
  })

  it("keeps editing available without recording a minimized introduction", async () => {
    await withDetailRoute(async (url, readIntroduction) => {
      const response = await fetch(`${url}?view=minimized`, {
        headers: { cookie: "hub_session=member-session" },
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        prototype: { canEdit: true },
        showPrototypeInfo: false,
      })
      expect(readIntroduction).not.toHaveBeenCalled()
    })
  })

  it("returns no body and records no introduction for a HEAD request", async () => {
    await withDetailRoute(async (url, readIntroduction) => {
      const response = await fetch(url, {
        method: "HEAD",
        headers: { cookie: "hub_session=member-session" },
      })
      expect(response.status).toBe(200)
      expect(await response.text()).toBe("")
      expect(readIntroduction).not.toHaveBeenCalled()
    })
  })

  it("shares one permission read between deletion and sharing per prototype request", async () => {
    const getVerifiedRepositoryPermission = vi
      .fn<NonNullable<ProductRouteDependencies["getVerifiedRepositoryPermission"]>>()
      .mockResolvedValue("write")
    async function authorize(input: Parameters<Hosted["authorize"]>[0]) {
      expect(await input.getRepositoryPermission()).toBe("write")
      return approval
    }
    async function canDeletePrototype(
      ...[, , , readPermission]: Parameters<
        NonNullable<ProductRouteDependencies["canDeletePrototype"]>
      >
    ) {
      return (await readPermission?.()) === "write"
    }

    await withDetailRoute(
      async (url) => {
        for (let request = 1; request <= 2; request += 1) {
          const response = await fetch(url, { headers: { cookie: "hub_session=member-session" } })
          expect(response.status).toBe(200)
          expect(await response.json()).toMatchObject({
            prototype: { canDelete: true, canManageShareLinks: true },
          })
          expect(getVerifiedRepositoryPermission).toHaveBeenCalledTimes(request)
        }
      },
      {
        hosted: { authorize },
        capabilities: { canDeletePrototype, getVerifiedRepositoryPermission },
      },
    )
  })

  it.each([
    { outcome: "allows", share: { canManageShareLinks: true } },
    { outcome: "denies", share: { canManageShareLinks: false } },
    { outcome: "cannot reach GitHub", share: { canManageShareLinks: false } },
    { outcome: "is not configured", share: {} },
  ])(
    "returns the same detail with share-link management only when the hosted sharing check $outcome",
    async ({ outcome, share }) => {
      const authorize = vi.fn<Hosted["authorize"]>()
      if (outcome === "allows") authorize.mockResolvedValue(approval)
      else if (outcome === "denies")
        authorize.mockRejectedValue(new PublicSharingError("forbidden", "Synthetic denial"))
      else authorize.mockRejectedValue(new GitHubProviderRequestError())

      await withDetailRoute(
        async (url, _readIntroduction, _visibility, detail) => {
          for (const [query, showPrototypeInfo] of [
            ["", true],
            ["?view=minimized", false],
          ] as const) {
            const response = await fetch(`${url}${query}`, {
              headers: { cookie: "hub_session=member-session" },
            })
            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({
              ...detail,
              prototype: { ...detail.prototype, canEdit: true, ...share },
              showPrototypeInfo,
              canBranch: true,
            })
          }
        },
        { hosted: outcome === "is not configured" ? undefined : { authorize } },
      )
    },
  )

  it.each([
    { outcome: "allows", status: 200 },
    { outcome: "fails unexpectedly", status: 500 },
  ])(
    "reads the prototype beside a slow share check and responds only after it $outcome",
    async ({ outcome, status }) => {
      let settle!: () => void
      const authorize = vi.fn<Hosted["authorize"]>(
        () =>
          new Promise((resolve, reject) => {
            settle = () =>
              outcome === "allows" ? resolve(approval) : reject(new Error("Synthetic outage"))
          }),
      )

      await withDetailRoute(
        async (url, readIntroduction) => {
          let responded = false
          const responding = fetch(url, { headers: { cookie: "hub_session=member-session" } })
          void responding.then(() => (responded = true))

          await vi.waitFor(() => expect(readIntroduction).toHaveBeenCalledOnce())
          expect(authorize).toHaveBeenCalledOnce()
          await new Promise((resolve) => setTimeout(resolve, 20))
          expect(responded).toBe(false)
          settle()

          const response = await responding
          expect(response.status).toBe(status)
          if (status === 200)
            expect(((await response.json()) as { prototype: object }).prototype).toMatchObject({
              canManageShareLinks: true,
            })
        },
        { hosted: { authorize } },
      )
    },
  )

  it.each([
    { change: "the Hub session ends", status: 401 },
    { change: "the repository is no longer visible", status: 404 },
  ])(
    "does not return the detail when $change while a slow share check runs",
    async ({ change, status }) => {
      let settle!: () => void
      const authorize = vi.fn<Hosted["authorize"]>(
        () =>
          new Promise((resolve) => {
            settle = () => resolve(approval)
          }),
      )

      await withDetailRoute(
        async (url, readIntroduction, visibility, _detail, restore) => {
          const responding = fetch(url, { headers: { cookie: "hub_session=member-session" } })
          await vi.waitFor(() => expect(readIntroduction).toHaveBeenCalledOnce())
          if (change === "the Hub session ends") restore.mockResolvedValue(null)
          else visibility.mockResolvedValue(false)
          settle()

          const response = await responding
          expect(response.status).toBe(status)
          // Only an error, never the prototype detail.
          expect(Object.keys((await response.json()) as object)).toEqual(["error"])
        },
        { hosted: { authorize } },
      )
    },
  )
})
