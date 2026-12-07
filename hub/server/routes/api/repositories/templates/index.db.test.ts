import { randomBytes, randomUUID } from "node:crypto"
import { once } from "node:events"
import { createServer, request } from "node:http"
import type { IncomingHttpHeaders } from "node:http"
import type { AddressInfo } from "node:net"
import { expect, it, vi } from "vitest"

import {
  productCatalogResponseSchema,
  productTemplateResponseSchema,
} from "../../../../../client/application/hub/product-contracts"
import { createApp } from "../../../../create-app"
import { hubSessionCookieName } from "../../../../integrations/express/hub-session-cookie-name"
import { prisma } from "../../../../integrations/prisma"
import { findBuildArtifact } from "../../../../repositories/build-artifacts/find-build-artifact"
import { findBuildPreviewTarget } from "../../../../repositories/build-artifacts/find-build-preview-target"
import { createProductRouteDependencies } from "../../product/create-product-route-dependencies"
import type { WorkspaceProductRouteDependencies } from "../../product/types"

async function withRepository(
  run: (fixture: {
    repositoryId: string
    files: Map<string, Uint8Array>
    read: (path?: string, repositoryId?: string) => Promise<Response>
    readPreview: (
      url: URL,
      cookie?: string,
    ) => Promise<{
      status: number | undefined
      headers: IncomingHttpHeaders
      bytes: Buffer
    }>
    permission: ReturnType<
      typeof vi.fn<NonNullable<WorkspaceProductRouteDependencies["getRepositoryPermission"]>>
    >
    endSession: () => void
  }) => Promise<void>,
  provider: "github" | "entra" = "github",
  hosting: "build-preview" | "artifact-storage" = "build-preview",
) {
  const { id: repositoryId } = await prisma.repository.create({
    data: { nameWithOwner: "example/templates", defaultBranch: "main", githubRepositoryId: 456 },
  })
  const { id: userId } = await prisma.user.create({ data: {} })
  const { id: membershipId } = await prisma.membership.create({ data: { userId } })
  await prisma.repositoryAccessGrant.create({
    data: { repositoryId, membershipId, observedAt: new Date() },
  })
  const origin = "http://localhost:5173"
  const files = new Map<string, Uint8Array>()
  const permission = vi
    .fn<NonNullable<WorkspaceProductRouteDependencies["getRepositoryPermission"]>>()
    .mockResolvedValue("read")
  const storage = {
    isReady: () => Promise.resolve(true),
    read: (key: string) => {
      const bytes = files.get(key)
      return Promise.resolve(
        bytes ? { status: "ok" as const, bytes } : { status: "not-found" as const },
      )
    },
    write: vi.fn(),
    delete: vi.fn(),
  }
  let sessionActive = true
  function restore() {
    if (!sessionActive) return Promise.resolve(null)
    return Promise.resolve({
      userId,
      membershipId,
      provider,
      sessionProvider: provider,
      login: "template-viewer",
      name: null,
      role: "MEMBER" as const,
    })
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
        ...(hosting === "artifact-storage" ? { artifactStorage: storage } : {}),
      }),
      preview:
        hosting === "artifact-storage"
          ? undefined
          : {
              applicationOrigin: origin,
              previewBaseOrigin: "http://preview.localhost:3001",
              encryptionKey: randomBytes(32),
              bridgeSource: "",
              findTargetById: (buildId, target) =>
                findBuildPreviewTarget(prisma, { buildId, target }),
              findArtifact: (buildId, path) => findBuildArtifact(prisma, buildId, path),
              storage,
            },
    }),
  )
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const { port } = server.address() as AddressInfo
  try {
    await run({
      repositoryId,
      files,
      permission,
      endSession: () => {
        sessionActive = false
      },
      read: (path = "/templates", targetRepositoryId = repositoryId) =>
        fetch(`http://127.0.0.1:${port}/api/repositories/${targetRepositoryId}${path}`, {
          headers: { Cookie: `${hubSessionCookieName}=template-test` },
          redirect: "manual",
        }),
      readPreview: (url, cookie = "") =>
        new Promise((resolve, reject) => {
          const outgoing = request(
            {
              hostname: "127.0.0.1",
              port,
              path: `${url.pathname}${url.search}`,
              headers: { Host: url.host, Cookie: cookie, Accept: "text/html" },
            },
            (response) => {
              const chunks: Buffer[] = []
              response.on("data", (chunk: Buffer) => chunks.push(chunk))
              response.on("end", () =>
                resolve({
                  status: response.statusCode,
                  headers: response.headers,
                  bytes: Buffer.concat(chunks),
                }),
              )
              response.on("error", reject)
            },
          )
          outgoing.on("error", reject)
          outgoing.end()
        }),
    })
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    )
  }
}

it("keeps the catalog, screenshot, and routed preview on one successful default-branch snapshot", async () => {
  await withRepository(async ({ repositoryId, read, readPreview, files }) => {
    const { id: prototypeId } = await prisma.prototype.create({
      data: { repositoryId, branchName: "main", replica: true },
    })
    const route = "/settings.v2?panel=1#heading"
    const manifest = Buffer.from(
      JSON.stringify({
        version: 1,
        templates: [
          {
            id: "settings",
            name: "Settings",
            category: "Administration",
            description: "Edit user preferences.",
            path: route,
          },
        ],
      }),
    )
    const manifestKey = randomUUID()
    const previewKey = randomUUID()
    const screenshotKey = randomUUID()
    const html = Buffer.from("<html><body>Saved Settings</body></html>")
    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
    files.set(manifestKey, manifest)
    files.set(previewKey, html)
    files.set(screenshotKey, png)
    const selected = await prisma.build.create({
      data: {
        prototypeId,
        number: 2,
        state: "successful",
        workflowCreatedAt: new Date("2026-01-03"),
        artifacts: {
          create: [
            {
              path: "templates.json",
              kind: "manifest",
              storageKey: manifestKey,
              byteLength: manifest.byteLength,
            },
            {
              path: "dist/index.html",
              kind: "dist",
              storageKey: previewKey,
              byteLength: html.byteLength,
            },
            {
              path: "screenshots/templates/settings/desktop.png",
              kind: "screenshot",
              storageKey: screenshotKey,
              byteLength: png.byteLength,
            },
          ],
        },
      },
    })
    await prisma.build.createMany({
      data: [
        { prototypeId, number: 3, state: "successful", workflowCreatedAt: new Date("2026-01-01") },
        { prototypeId, number: 4, state: "failed", workflowCreatedAt: new Date("2026-01-04") },
      ],
    })
    const list = await read()
    expect(list.status).toBe(200)
    const catalog = (await list.json()) as {
      templates: { id: string; screenshotUrl: string }[]
    }
    expect(catalog).toMatchObject({ canCreate: true, submissionMode: "copilot" })
    const { templates } = catalog
    expect(templates.map(({ id }) => id)).toEqual(["default", "settings"])
    expect(templates[1]).toMatchObject({ buildNumber: 2, category: "Administration", route })
    const screenshot = new URL(templates[1]!.screenshotUrl)
    expect(screenshot.pathname).toContain(`/template-builds/${selected.id}/access`)
    const detail = await read("/templates/settings")
    expect(detail.status).toBe(200)
    const saved = (await detail.json()) as {
      template: { previewUrl: string }
      initialRoute: string
    }
    expect(saved).toMatchObject({ canCreate: true, submissionMode: "copilot" })
    const { template, initialRoute } = saved
    const preview = new URL(template.previewUrl)
    expect(preview.pathname).toBe(screenshot.pathname)
    expect(preview.searchParams.get("route")).toBe(initialRoute)
    expect(initialRoute).toBe(route)

    const accessPath = preview.pathname.slice(`/api/repositories/${repositoryId}`.length)
    const granted = await read(accessPath + preview.search)
    expect(granted.status).toBe(302)
    const authorize = new URL(granted.headers.get("location")!)
    expect(authorize.origin).toBe(`http://${selected.id}.preview.localhost:3001`)
    const exchanged = await readPreview(authorize)
    expect(exchanged.status).toBe(303)
    expect(exchanged.headers.location).toBe(route)
    const cookie = exchanged.headers["set-cookie"]?.[0]?.split(";", 1)[0]
    expect(cookie).toBeDefined()
    const frame = await readPreview(new URL(route, authorize), cookie)
    expect(frame.bytes.toString()).toContain("Saved Settings")
    const previewScreenshot = new URL(
      "/__replica/screenshots/templates/settings/desktop.png",
      authorize,
    )
    expect((await readPreview(previewScreenshot)).status).toBe(404)
    const captured = await readPreview(previewScreenshot, cookie)
    expect(captured.headers["content-type"]).toBe("image/png")
    expect(captured.bytes).toEqual(png)

    files.delete(manifestKey)
    expect((await read()).status).toBe(503)
    await prisma.repository.update({
      where: { id: repositoryId },
      data: { defaultBranch: "trunk" },
    })
    const renamed = await read()
    expect(await renamed.json()).toMatchObject({ templates: [{ id: "default", previewUrl: null }] })
    expect((await read(accessPath + screenshot.search)).status).toBe(404)
  })
})

it("offers a visible reader a hosted handoff without granting listing management", async () => {
  await withRepository(async ({ read, permission }) => {
    expect(await (await read("/templates/default")).json()).toMatchObject({
      canCreate: true,
      submissionMode: "copilot",
      template: { id: "default" },
    })
    expect(await (await read("/create/permission")).json()).toEqual({ canCreate: true })
    const management = await read("/prototype-management")
    expect(management.status).toBe(404)
    permission.mockResolvedValue("write")
    expect((await read("/prototype-management")).status).toBe(200)
    expect(await (await read()).json()).toMatchObject({
      canCreate: true,
      submissionMode: "copilot",
    })
    expect(await (await read("/create/permission")).json()).toEqual({ canCreate: true })
  })
})

it("allows a visible viewer to start a handoff without checking GitHub permission", async () => {
  await withRepository(async ({ read, permission }) => {
    permission.mockRejectedValue(new Error("GitHub unavailable"))

    for (const path of ["/templates", "/templates/default"]) {
      const response = await read(path)
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        canCreate: true,
        submissionMode: "copilot",
      })
    }
    const handoff = await read("/create/permission")
    expect(handoff.status).toBe(200)
    expect(await handoff.json()).toEqual({ canCreate: true })
    expect(permission).not.toHaveBeenCalled()
  })
})

it("lets an Entra viewer start a Copilot handoff from the blank template", async () => {
  await withRepository(async ({ read }) => {
    for (const path of ["/templates", "/templates/default"]) {
      const response = await read(path)
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        canCreate: true,
        submissionMode: "copilot",
      })
    }
    expect(await (await read("/templates/default")).json()).toMatchObject({
      template: { id: "default" },
    })
    expect(await (await read("/create/permission")).json()).toEqual({ canCreate: true })
  }, "entra")
})

it("conceals the composer and Copilot handoff from a viewer outside repository scope", async () => {
  await withRepository(async ({ repositoryId, read, permission }) => {
    await prisma.repositoryAccessGrant.deleteMany({ where: { repositoryId } })
    permission.mockResolvedValue("write")
    expect((await read()).status).toBe(404)
    expect((await read("/templates/default")).status).toBe(404)
    const denied = await read("/create/permission")
    expect(denied.status).toBe(404)
    expect(await denied.json()).not.toHaveProperty("canCopy")
  })
})

it.each(["one repository grant is removed", "the Hub session ends"] as const)(
  "blocks minted private grants and existing preview assets after %s",
  async (change) => {
    await withRepository(async ({ repositoryId, files, read, readPreview, endSession }) => {
      const grant = await prisma.repositoryAccessGrant.findFirstOrThrow({ where: { repositoryId } })
      const other = await prisma.repository.create({
        data: { nameWithOwner: "example/retained", defaultBranch: "main", githubRepositoryId: 457 },
      })
      await prisma.repositoryAccessGrant.create({
        data: { membershipId: grant.membershipId, repositoryId: other.id, observedAt: new Date() },
      })
      const prototype = await prisma.prototype.create({
        data: { repositoryId, branchName: "prototype/private" },
      })
      const html = Buffer.from("<main>Private document</main>")
      const screenshot = Buffer.from("private screenshot")
      files.set("private-document", html)
      files.set("private-screenshot", screenshot)
      await prisma.build.create({
        data: {
          prototypeId: prototype.id,
          number: 1,
          state: "successful",
          artifacts: {
            create: [
              {
                kind: "dist",
                path: "dist/index.html",
                storageKey: "private-document",
                byteLength: html.length,
              },
              {
                kind: "screenshot",
                path: "screenshots/desktop.png",
                storageKey: "private-screenshot",
                byteLength: screenshot.length,
              },
            ],
          },
        },
      })
      async function mint(target: "preview" | "desktop") {
        const response = await read(`/prototypes/${prototype.id}/builds/1/access?target=${target}`)
        expect(response.status).toBe(302)
        return new URL(response.headers.get("location")!)
      }
      const preview = await mint("preview")
      const desktop = await mint("desktop")
      const exchanged = await readPreview(preview)
      expect(exchanged.status).toBe(303)
      const cookie = exchanged.headers["set-cookie"]![0]!.split(";", 1)[0]
      const documentUrl = new URL("/index.html", preview)
      const screenshotUrl = new URL("/__replica/screenshots/desktop.png", preview)
      expect((await readPreview(documentUrl, cookie)).status).toBe(200)
      expect((await readPreview(screenshotUrl, cookie)).bytes).toEqual(screenshot)

      if (change === "the Hub session ends") {
        endSession()
      } else {
        await prisma.repositoryAccessGrant.delete({ where: { id: grant.id } })
        expect((await read("/templates/default", other.id)).status).toBe(200)
      }
      for (const handoff of [preview, desktop]) {
        const denied = await readPreview(handoff)
        expect(denied.status).toBe(404)
        expect(denied.headers["set-cookie"]).toBeUndefined()
      }
      for (const asset of [documentUrl, screenshotUrl]) {
        expect((await readPreview(asset, cookie)).status).toBe(404)
      }
    })
  },
)

it("lists and shows saved templates with Hub-served screenshots when Build previews are not hosted", async () => {
  await withRepository(
    async ({ repositoryId, read, files }) => {
      const { id: prototypeId } = await prisma.prototype.create({
        data: { repositoryId, branchName: "main", replica: true },
      })
      const manifest = Buffer.from(
        JSON.stringify({
          version: 1,
          templates: [
            {
              id: "settings",
              name: "Settings",
              category: "Administration",
              description: "Edit preferences.",
              path: "/settings",
            },
          ],
        }),
      )
      const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
      const manifestKey = randomUUID()
      const screenshotKey = randomUUID()
      files.set(manifestKey, manifest)
      files.set(screenshotKey, png)
      const build = await prisma.build.create({
        data: {
          prototypeId,
          number: 3,
          state: "successful",
          artifacts: {
            create: [
              {
                path: "templates.json",
                kind: "manifest",
                storageKey: manifestKey,
                byteLength: manifest.byteLength,
              },
              {
                path: "dist/index.html",
                kind: "dist",
                storageKey: randomUUID(),
                byteLength: 1,
              },
              {
                path: "screenshots/templates/settings/desktop.png",
                kind: "screenshot",
                storageKey: screenshotKey,
                byteLength: png.byteLength,
              },
            ],
          },
        },
      })
      const screenshotPath = `/template-builds/${build.id}/screenshots/settings/light`

      const list = await read()
      expect(list.status).toBe(200)
      const catalog: unknown = await list.json()
      expect(productCatalogResponseSchema.safeParse(catalog).success).toBe(true)
      expect(catalog).toMatchObject({
        templates: [
          { id: "default", previewUrl: null, screenshotUrl: null },
          {
            id: "settings",
            buildNumber: 3,
            previewUrl: null,
            screenshotUrl: `http://localhost:5173/api/repositories/${repositoryId}${screenshotPath}`,
            darkScreenshotUrl: null,
          },
        ],
      })
      const detail = await read("/templates/settings")
      expect(detail.status).toBe(200)
      const saved: unknown = await detail.json()
      expect(productTemplateResponseSchema.safeParse(saved).success).toBe(true)
      expect(saved).toMatchObject({
        template: { id: "settings", previewUrl: null },
        initialRoute: "/settings",
      })

      const screenshot = await read(screenshotPath)
      expect(screenshot.status).toBe(200)
      expect(screenshot.headers.get("content-type")).toBe("image/png")
      expect(Buffer.from(await screenshot.arrayBuffer())).toEqual(png)
      expect((await read(`/template-builds/${build.id}/screenshots/settings/dark`)).status).toBe(
        404,
      )
      expect((await read(`/template-builds/${build.id}/screenshots/missing/light`)).status).toBe(
        404,
      )
      expect((await read(`/template-builds/${build.id}/access?target=desktop`)).status).toBe(404)
    },
    "github",
    "artifact-storage",
  )
})
