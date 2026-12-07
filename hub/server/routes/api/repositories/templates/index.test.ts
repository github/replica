import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import express from "express"
import { describe, expect, it, vi } from "vitest"

import type { CurrentSessionDependencies } from "../../auth/types"
import { GitHubProviderRequestError } from "../../../../integrations/github/errors"
import type { WorkspaceProductRouteDependencies } from "../../product/types"
import { templateRoutes } from "."

type Viewer = NonNullable<Awaited<ReturnType<CurrentSessionDependencies["restore"]>>>

type ReadBuildArtifact = NonNullable<WorkspaceProductRouteDependencies["readBuildArtifact"]>

const buildId = randomUUID()
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
const manifest = new TextEncoder().encode(
  JSON.stringify({
    version: 1,
    templates: [
      {
        id: "settings",
        name: "Settings",
        category: "Admin",
        description: "Preferences",
        path: "/settings",
      },
    ],
  }),
)

async function withTemplates(
  options: { provider: string; administrator?: boolean; permission?: "read" | "write" },
  run: (fixture: {
    read: (path: string, cookie?: string) => Promise<Response>
    visibility: ReturnType<typeof vi.fn<WorkspaceProductRouteDependencies["isRepositoryVisible"]>>
    restore: ReturnType<typeof vi.fn<CurrentSessionDependencies["restore"]>>
    readBuildArtifact: ReturnType<typeof vi.fn<ReadBuildArtifact>>
  }) => Promise<void>,
) {
  const repositoryId = randomUUID()
  const viewer: Viewer = {
    userId: randomUUID(),
    membershipId: randomUUID(),
    provider: options.provider,
    sessionProvider: options.provider,
    login: "member",
    name: null,
    role: options.administrator ? "ADMINISTRATOR" : "MEMBER",
  }
  const restore = vi.fn<CurrentSessionDependencies["restore"]>().mockResolvedValue(viewer)
  const visibility = vi
    .fn<WorkspaceProductRouteDependencies["isRepositoryVisible"]>()
    .mockResolvedValue(true)
  const readBuildArtifact = vi
    .fn<ReadBuildArtifact>()
    .mockResolvedValue({ status: "ok", bytes: png })
  const product: WorkspaceProductRouteDependencies & {
    templates: NonNullable<WorkspaceProductRouteDependencies["templates"]>
  } = {
    isRepositoryVisible: visibility,
    getRepositoryPermission: vi.fn().mockResolvedValue(options.permission ?? "read"),
    templates: {
      findBuild: vi.fn((_viewer, _repositoryId, requestedBuildId?: string) =>
        Promise.resolve({
          repository: {
            id: repositoryId,
            nameWithOwner: "team/design",
            defaultBranch: "main",
            localPath: null,
          },
          build:
            requestedBuildId === buildId
              ? {
                  id: buildId,
                  number: 1,
                  prototypeId: randomUUID(),
                  artifacts: [
                    {
                      path: "templates.json",
                      storageKey: "manifest",
                      byteLength: manifest.byteLength,
                    },
                    {
                      path: "screenshots/templates/settings/desktop.png",
                      storageKey: "screenshot",
                      byteLength: png.byteLength,
                    },
                  ],
                }
              : null,
        }),
      ),
      storage: { read: () => Promise.resolve({ status: "ok", bytes: manifest }) },
    },
    readBuildArtifact,
    listRepositories: vi.fn(),
    findRepositoryIndex: vi.fn(),
    findRepositoryAuthors: vi.fn(),
    findPrototypeDetail: vi.fn(),
    readPrototypeWithIntroduction: vi.fn(),
    editPrototypeMetadata: vi.fn(),
    findBuildPreviewTarget: vi.fn(),
  }
  const routes = templateRoutes({ restore }, product, undefined, "https://hub.example")
  const app = express()
  app.get("/repositories/:repositoryId/templates", routes.catalog)
  app.get("/repositories/:repositoryId/templates/:templateId", routes.detail)
  app.get("/repositories/:repositoryId/create/permission", routes.permission)
  app.get(
    "/repositories/:repositoryId/template-builds/:buildId/screenshots/:templateId/:theme",
    routes.screenshot!,
  )
  const server = createServer(app)
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  try {
    const { port } = server.address() as AddressInfo
    await run({
      visibility,
      restore,
      readBuildArtifact,
      read: (path, cookie = "hub_session=member-session") =>
        fetch(`http://127.0.0.1:${port}/repositories/${repositoryId}${path}`, {
          headers: { cookie },
        }),
    })
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    )
  }
}

describe("templateRoutes()", () => {
  it.each([
    { access: "GitHub read-only", provider: "github", permission: "read" as const },
    { access: "Entra member", provider: "entra" },
    { access: "Hub administrator", provider: "github", administrator: true },
    { access: "GitHub writer", provider: "github", permission: "write" as const },
  ])("allows a visible $access to compose and start without repository writes", async (viewer) => {
    await withTemplates(viewer, async ({ read }) => {
      for (const path of ["/templates", "/templates/default", "/create/permission"]) {
        const response = await read(path)
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({ canCreate: true })
      }
    })
  })

  it("denies an anonymous caller and a hidden repository even for an administrator", async () => {
    await withTemplates(
      { provider: "github", administrator: true },
      async ({ read, visibility }) => {
        visibility.mockResolvedValue(false)
        for (const path of ["/templates", "/templates/default", "/create/permission"]) {
          expect((await read(path, "")).status).toBe(401)
          expect((await read(path)).status).toBe(404)
        }
      },
    )
  })

  it("reports visibility provider failures instead of granting an administrator access", async () => {
    await withTemplates(
      { provider: "github", administrator: true },
      async ({ read, visibility }) => {
        visibility.mockRejectedValue(new GitHubProviderRequestError())
        for (const path of ["/templates", "/templates/default", "/create/permission"]) {
          const response = await read(path)
          expect(response.status).toBe(503)
          expect((await response.json()) as unknown).toHaveProperty("error")
        }
      },
    )
  })

  it("does not return kickoff permission after the session is revoked during the read", async () => {
    await withTemplates({ provider: "entra" }, async ({ read, restore }) => {
      const viewer = await restore("test-session")
      restore.mockReset().mockResolvedValueOnce(viewer).mockResolvedValueOnce(null)
      expect((await read("/create/permission")).status).toBe(401)
    })
  })

  describe("template screenshots", () => {
    const path = `/template-builds/${buildId}/screenshots/settings/light`

    it("serves a saved screenshot from the selected Build to a visible member", async () => {
      await withTemplates({ provider: "github" }, async ({ read, readBuildArtifact }) => {
        const response = await read(path)
        expect(response.status).toBe(200)
        expect(response.headers.get("content-type")).toBe("image/png")
        expect(new Uint8Array(await response.arrayBuffer())).toEqual(png)
        expect(readBuildArtifact).toHaveBeenCalledWith(
          buildId,
          "screenshots/templates/settings/desktop.png",
          expect.any(Function),
        )
      })
    })

    it("refuses anonymous, other-snapshot, and hidden-repository requests", async () => {
      await withTemplates(
        { provider: "github" },
        async ({ read, visibility, readBuildArtifact }) => {
          expect((await read(path, "")).status).toBe(401)
          for (const other of [
            `/template-builds/${randomUUID()}/screenshots/settings/light`,
            `/template-builds/${buildId}/screenshots/missing/light`,
            `/template-builds/${buildId}/screenshots/settings/dark`,
          ]) {
            expect((await read(other)).status).toBe(404)
          }
          expect(readBuildArtifact).not.toHaveBeenCalled()
          visibility.mockResolvedValue(false)
          const hidden = await read(path)
          expect(hidden.status).toBe(404)
          expect(hidden.headers.get("content-type")).not.toBe("image/png")
        },
      )
    })

    it("withholds bytes when access ends during the storage read", async () => {
      await withTemplates(
        { provider: "github" },
        async ({ read, visibility, restore, readBuildArtifact }) => {
          readBuildArtifact.mockImplementationOnce(() => {
            visibility.mockResolvedValue(false)
            return Promise.resolve({ status: "ok", bytes: png })
          })
          const hidden = await read(path)
          expect(hidden.status).toBe(404)
          expect(hidden.headers.get("content-type")).not.toBe("image/png")

          visibility.mockResolvedValue(true)
          readBuildArtifact.mockImplementationOnce(() => {
            restore.mockResolvedValue(null)
            return Promise.resolve({ status: "ok", bytes: png })
          })
          const signedOut = await read(path)
          expect(signedOut.status).toBe(401)
          expect(signedOut.headers.get("content-type")).not.toBe("image/png")
        },
      )
    })

    it("reports unavailable storage or refused reservations as temporarily unavailable", async () => {
      await withTemplates({ provider: "github" }, async ({ read, readBuildArtifact }) => {
        readBuildArtifact.mockResolvedValueOnce({ status: "unavailable" })
        expect((await read(path)).status).toBe(503)
      })
    })
  })
})
