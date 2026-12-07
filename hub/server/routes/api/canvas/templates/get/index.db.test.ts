import { randomBytes } from "node:crypto"
import { once } from "node:events"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { describe, expect, it, vi } from "vitest"

import { createApp } from "../../../../../create-app"
import { canvasDigest } from "../../../../../domains/canvas/credentials"
import { prisma } from "../../../../../integrations/prisma"
import { createProductRouteDependencies } from "../../../product/create-product-route-dependencies"
import type { WorkspaceProductRouteDependencies } from "../../../product/types"

async function withCatalog(
  run: (fixture: {
    repositoryId: string
    membershipId: string
    grantId: number
    files: Map<string, Uint8Array>
    beforeRead: { run: () => Promise<void> }
    permission: ReturnType<
      typeof vi.fn<NonNullable<WorkspaceProductRouteDependencies["getRepositoryPermission"]>>
    >
    read: (query?: string, headers?: Record<string, string>) => Promise<Response>
  }) => Promise<void>,
  { previewHosting = true }: { previewHosting?: boolean } = {},
) {
  const provider = await prisma.authenticationProvider.create({
    data: { key: "github", enabled: false },
  })
  const revision = await prisma.authenticationProviderRevision.create({
    data: { providerId: provider.id, revision: 1, configurationDigest: "c".repeat(64) },
  })
  await prisma.authenticationProvider.update({
    where: { id: provider.id },
    data: { enabled: true, selectedRevisionId: revision.id },
  })
  const user = await prisma.user.create({
    data: { profile: { create: { provider: "github", login: "template-viewer" } } },
  })
  const identity = await prisma.externalIdentity.create({
    data: {
      userId: user.id,
      provider: "github",
      issuer: "https://github.com",
      subject: "123",
    },
  })
  const membership = await prisma.membership.create({
    data: {
      userId: user.id,
      assignments: {
        create: {
          externalIdentityId: identity.id,
          providerRevisionId: revision.id,
          providerAssignmentSubject: "repository:456",
          role: "MEMBER",
          source: "AUTHENTICATION_PROVIDER",
        },
      },
    },
  })
  const repository = await prisma.repository.create({
    data: {
      nameWithOwner: "example/templates",
      defaultBranch: "main",
      githubRepositoryId: 456,
      accessGrants: { create: { membershipId: membership.id, observedAt: new Date() } },
    },
  })
  const revocation = await prisma.sessionRevocationState.upsert({
    where: { key: "global" },
    create: { key: "global" },
    update: {},
  })
  await prisma.gitHubRepositoryAccessState.upsert({
    where: { key: "global" },
    create: { key: "global" },
    update: {},
  })
  const token = `rp_${randomBytes(32).toString("base64url")}`
  const grant = await prisma.canvasGrant.create({
    data: {
      repositoryId: repository.id,
      membershipId: membership.id,
      externalIdentityId: identity.id,
      providerRevisionId: revision.id,
      revocationRevision: revocation.revision,
      tokenDigest: canvasDigest(token),
      expiresAt: new Date(Date.now() + 60 * 60_000),
    },
  })
  const files = new Map<string, Uint8Array>()
  const beforeRead = { run: () => Promise.resolve() }
  const permission = vi
    .fn<NonNullable<WorkspaceProductRouteDependencies["getRepositoryPermission"]>>()
    .mockResolvedValue("read")
  const viewer = {
    userId: user.id,
    membershipId: membership.id,
    externalIdentityId: identity.id,
    provider: "github",
    sessionProvider: "github",
    login: "template-viewer",
    name: null,
    role: "MEMBER" as const,
  }
  function restore() {
    return Promise.resolve(viewer)
  }
  const origin = "http://localhost:5173"
  const storage = {
    isReady: () => Promise.resolve(true),
    read: async (key: string) => {
      await beforeRead.run()
      const bytes = files.get(key)
      return bytes ? ({ status: "ok", bytes } as const) : ({ status: "not-found" } as const)
    },
    write: vi.fn(),
    delete: vi.fn(),
  }
  const server = createServer(
    createApp({
      authentication: {
        currentSession: { restore },
        signOut: { applicationOrigin: origin, secureCookie: false, end: vi.fn() },
      },
      product: createProductRouteDependencies({
        scopeGitHubMembers: true,
        getRepositoryPermission: permission,
        ...(previewHosting ? {} : { artifactStorage: storage }),
      }),
      preview: previewHosting
        ? {
            applicationOrigin: origin,
            previewBaseOrigin: "http://preview.localhost:3001",
            encryptionKey: randomBytes(32),
            bridgeSource: "",
            restoreSession: restore,
            findTargetById: vi.fn().mockResolvedValue(null),
            findArtifact: vi.fn().mockResolvedValue(null),
            storage,
          }
        : undefined,
    }),
  )
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  try {
    const { port } = server.address() as AddressInfo
    await run({
      repositoryId: repository.id,
      membershipId: membership.id,
      grantId: grant.id,
      files,
      beforeRead,
      permission,
      read: (query = "", headers = {}) =>
        fetch(`http://127.0.0.1:${port}/api/canvas/templates${query}`, {
          headers: { Authorization: `Bearer ${token}`, ...headers },
        }),
    })
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    )
  }
}

describe("GET /api/canvas/templates", () => {
  it("reads saved templates from artifact storage when Build previews are not hosted", async () => {
    await withCatalog(
      async ({ repositoryId, files, read }) => {
        const prototype = await prisma.prototype.create({
          data: { repositoryId, branchName: "main", replica: true },
        })
        const bytes = Buffer.from(
          JSON.stringify({
            version: 1,
            templates: [
              {
                id: "settings",
                name: "Settings",
                category: "Account",
                description: "Edit your profile.",
                path: "/settings",
              },
            ],
          }),
        )
        files.set("storage-only-manifest", bytes)
        await prisma.build.create({
          data: {
            prototypeId: prototype.id,
            number: 1,
            state: "successful",
            artifacts: {
              create: {
                kind: "manifest",
                path: "templates.json",
                storageKey: "storage-only-manifest",
                byteLength: bytes.length,
              },
            },
          },
        })
        const response = await read()
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({
          templates: [{ id: "default" }, { id: "settings", route: "/settings" }],
        })
      },
      { previewHosting: false },
    )
  })

  it("works before any prototype exists and selects the latest successful default-branch Build", async () => {
    await withCatalog(async ({ repositoryId, files, read }) => {
      const empty = await read()
      expect(empty.status).toBe(200)
      expect(empty.headers.get("cache-control")).toBe("private, no-store")
      expect(await empty.json()).toMatchObject({
        templates: [{ id: "default", name: "Default", route: "/" }],
      })
      const main = await prisma.prototype.create({
        data: { repositoryId, branchName: "main", replica: true },
      })
      const feature = await prisma.prototype.create({
        data: { repositoryId, branchName: "prototype/newer" },
      })
      const route = "/settings?tab=profile#name"
      const bytes = Buffer.from(
        JSON.stringify({
          version: 1,
          templates: [
            {
              id: "settings",
              name: "Settings",
              category: "Account",
              description: "Edit your profile.",
              path: route,
            },
          ],
        }),
      )
      files.set("selected-manifest", bytes)
      const selected = await prisma.build.create({
        data: {
          prototypeId: main.id,
          number: 2,
          state: "successful",
          workflowCreatedAt: new Date("2026-11-03"),
          artifacts: {
            create: {
              kind: "manifest",
              path: "templates.json",
              storageKey: "selected-manifest",
              byteLength: bytes.length,
            },
          },
        },
      })
      await prisma.build.createMany({
        data: [
          {
            prototypeId: main.id,
            number: 3,
            state: "successful",
            workflowCreatedAt: new Date("2026-11-01"),
          },
          {
            prototypeId: main.id,
            number: 4,
            state: "failed",
            workflowCreatedAt: new Date("2026-11-04"),
          },
          {
            prototypeId: feature.id,
            number: 1,
            state: "successful",
            workflowCreatedAt: new Date("2026-11-05"),
          },
        ],
      })
      const response = await read("?repository_github_id=456")
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        templates: [
          { id: "default", name: "Default", route: "/" },
          { id: "settings", name: "Settings", route },
        ],
      })
      await prisma.buildArtifact.deleteMany({ where: { buildId: selected.id } })
      const withoutManifest = await read()
      expect(withoutManifest.status).toBe(200)
      expect(await withoutManifest.json()).toMatchObject({
        templates: [{ id: "default", name: "Default", route: "/" }],
      })
    })
  })

  it("requires a live Canvas bearer even when a valid Hub browser session is present", async () => {
    await withCatalog(async ({ grantId, read }) => {
      for (const Authorization of ["", "Bearer rp_invalid", `Bearer rp_${"x".repeat(43)}`]) {
        expect(
          (await read("", { Authorization, Cookie: "hub_session=valid-browser-session" })).status,
        ).toBe(401)
      }
      await prisma.canvasGrant.update({
        where: { id: grantId },
        data: { expiresAt: new Date(Date.now() - 1_000) },
      })
      expect((await read()).status).toBe(401)
      await prisma.canvasGrant.update({
        where: { id: grantId },
        data: { expiresAt: new Date(Date.now() + 60_000), revokedAt: new Date() },
      })
      expect((await read()).status).toBe(401)
    })
  })

  it("keeps the catalog behind Canvas browser and protocol-version guards", async () => {
    await withCatalog(async ({ read }) => {
      const browserHeaders: Record<string, string>[] = [
        { Origin: "http://localhost:5173" },
        { "Sec-Fetch-Site": "same-origin" },
      ]
      for (const headers of browserHeaders) {
        const response = await read("", headers)
        expect(response.status).toBe(403)
        expect(await response.json()).not.toHaveProperty("templates")
      }
      const incompatible = await read("", { "X-Replica-Canvas-Version": "999" })
      expect(incompatible.status).toBe(409)
      expect(await incompatible.json()).not.toHaveProperty("templates")
    })
  })

  it("rejects malformed or extra query fields and conceals other repositories", async () => {
    await withCatalog(async ({ read }) => {
      await prisma.repository.create({
        data: { nameWithOwner: "private/other", defaultBranch: "main", githubRepositoryId: 789 },
      })
      for (const query of [
        "?repository_github_id=0",
        "?repository_github_id=not-a-number",
        "?repository_github_id=456&repository_github_id=789",
        "?repository_github_id[other]=456",
        "?repositoryId=789",
        "?branch=main",
      ]) {
        expect((await read(query)).status, query).toBe(400)
      }
      const crossRepository = await read("?repository_github_id=789")
      expect(crossRepository.status).toBe(404)
      expect(await crossRepository.json()).not.toHaveProperty("templates")
    })
  })

  it("denies current permission loss and missing stored repository access", async () => {
    await withCatalog(async ({ repositoryId, permission, read }) => {
      permission.mockResolvedValue("none")
      expect((await read()).status).toBe(403)
      permission.mockResolvedValue("read")
      await prisma.repositoryAccessGrant.deleteMany({ where: { repositoryId } })
      const denied = await read()
      expect(denied.status).toBe(404)
      expect(await denied.json()).not.toHaveProperty("templates")
    })
  })

  it.each(["connection revocation", "repository access loss", "ending all Hub sessions"] as const)(
    "withholds manifest data after %s during storage access",
    async (change) => {
      await withCatalog(async ({ repositoryId, grantId, files, beforeRead, read }) => {
        const prototype = await prisma.prototype.create({
          data: { repositoryId, branchName: "main", replica: true },
        })
        const bytes = Buffer.from('{"version":1,"templates":[]}')
        files.set("delayed-manifest", bytes)
        await prisma.build.create({
          data: {
            prototypeId: prototype.id,
            number: 1,
            state: "successful",
            artifacts: {
              create: {
                kind: "manifest",
                path: "templates.json",
                storageKey: "delayed-manifest",
                byteLength: bytes.length,
              },
            },
          },
        })
        beforeRead.run = async () => {
          if (change === "connection revocation") {
            await prisma.canvasGrant.update({
              where: { id: grantId },
              data: { revokedAt: new Date() },
            })
          } else if (change === "repository access loss") {
            await prisma.repositoryAccessGrant.deleteMany({ where: { repositoryId } })
          } else {
            await prisma.sessionRevocationState.update({
              where: { key: "global" },
              data: { revision: { increment: 1 } },
            })
          }
        }
        const response = await read()
        expect(response.status).toBe(401)
        expect(await response.json()).not.toHaveProperty("templates")
      })
    },
  )
})
