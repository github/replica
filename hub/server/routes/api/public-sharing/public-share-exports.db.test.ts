import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import pino from "pino"
import { describe, expect, it, vi } from "vitest"

import { createAdministratorSession } from "../../../../test/database/create-administrator-session"
import { createMemoryPublicShareExportStorage } from "../../../../test/public-share-export-storage"
import { createApp } from "../../../create-app"
import { hashAuthenticationValue } from "../../../domains/authentication/hash-authentication-value"
import { digestDistFiles } from "../../../domains/build-artifacts/digest-dist-files"
import { createPublicSharingService } from "../../../domains/public-sharing/create-public-sharing-service"
import { prisma } from "../../../integrations/prisma"
import type { CurrentSessionDependencies } from "../auth/types"
import { createProductRouteDependencies } from "../product/create-product-route-dependencies"
import type { ProductRouteDependencies } from "../product/types"

const applicationOrigin = "https://replica.example.com"
const publicOrigin = "https://reader.example.net"
const environment = {
  HUB_APPLICATION_ORIGIN: applicationOrigin,
  HUB_AUTHENTICATION_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
}
const linkForm = { buildNumber: 1, expiration: "seven_days", label: "Checkout review" }

type Viewer = NonNullable<Awaited<ReturnType<CurrentSessionDependencies["restore"]>>>
type Permission = NonNullable<ProductRouteDependencies["getVerifiedRepositoryPermission"]>

async function createActor(subject: string) {
  const user = await prisma.user.create({ data: {} })
  const identity = await prisma.externalIdentity.create({
    data: { issuer: "https://github.com", provider: "github", subject, userId: user.id },
  })
  const viewer: Viewer = {
    externalIdentityId: identity.id,
    login: `user-${subject}`,
    membershipId: randomUUID(),
    name: null,
    provider: "github",
    role: "MEMBER",
    sessionProvider: "github",
    userId: user.id,
  }
  return viewer
}

async function createTarget(privatePreviewState: "ready" | null) {
  const repository = await prisma.repository.create({
    data: { githubRepositoryId: 901, defaultBranch: "main", nameWithOwner: "octo/designs" },
  })
  const prototype = await prisma.prototype.create({
    data: { repositoryId: repository.id, branchName: "proto/checkout" },
  })
  const html = Buffer.from("<main>Checkout</main>")
  await prisma.build.create({
    data: {
      prototypeId: prototype.id,
      number: 1,
      state: "successful",
      githubWorkflowRunId: 1201,
      privatePreviewState,
      distDigest: digestDistFiles([{ kind: "dist", path: "dist/index.html", bytes: html }]),
      artifacts: {
        create: [
          {
            kind: "dist",
            path: "dist/index.html",
            storageKey: randomUUID(),
            byteLength: html.byteLength,
          },
        ],
      },
    },
  })
  return { links: `/api/repositories/${repository.id}/prototypes/${prototype.id}/share-links` }
}

async function startHub(viewers: Record<string, Viewer>, permission: Permission) {
  const exports = createMemoryPublicShareExportStorage()
  const sharing = await createPublicSharingService(prisma, environment, {
    mode: "hosted",
    exports: {
      origin: publicOrigin,
      storage: exports.storage,
      enqueue: () => Promise.resolve(),
      logger: pino({ enabled: false }),
    },
  })
  const sessions = new Map(
    Object.entries(viewers).map(([name, viewer]) => [hashAuthenticationValue(name), viewer]),
  )
  const server = createServer(
    createApp({
      logger: pino({ enabled: false }),
      authentication: {
        currentSession: { restore: (digest) => Promise.resolve(sessions.get(digest) ?? null) },
        signOut: { applicationOrigin, secureCookie: true, end: vi.fn() },
      },
      product: {
        ...createProductRouteDependencies({ applicationOrigin }),
        getVerifiedRepositoryPermission: permission,
      },
      publicSharing: sharing,
    }),
  )
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const { port } = server.address() as AddressInfo
  return {
    exports,
    async request(path: string, viewer: string, method = "GET", body?: unknown) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: {
          cookie: `__Host-hub_session=${viewer}`,
          origin: applicationOrigin,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      return { status: response.status, body: (await response.json()) as Record<string, unknown> }
    },
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  }
}

describe("public share export links", () => {
  it("creates links on the public origin and limits management to users with write access", async () => {
    const target = await createTarget("ready")
    const administrator = await createActor("51")
    const reader = await createActor("52")
    const hub = await startHub({ administrator, reader }, (viewer) =>
      Promise.resolve(viewer.membershipId === administrator.membershipId ? "admin" : "read"),
    )
    try {
      expect((await hub.request(target.links, "administrator")).body).toMatchObject({
        backend: "export",
        selectedBuildShareable: true,
        links: [],
      })
      expect(await hub.request(target.links, "administrator", "POST", linkForm)).toEqual({
        status: 422,
        body: {
          code: "share_link_password_required",
          error: "Public links need a password of at least 16 characters.",
        },
      })
      expect(
        await hub.request(target.links, "administrator", "POST", {
          ...linkForm,
          password: "fifteen-chars15",
        }),
      ).toEqual({
        status: 422,
        body: {
          code: "share_link_password_invalid",
          error: "Use a password with at least 16 characters and at most 256 bytes.",
        },
      })
      expect(
        (
          await hub.request(target.links, "administrator", "POST", {
            ...linkForm,
            password: "a".repeat(1_100),
          })
        ).body,
      ).toMatchObject({ code: "share_link_password_invalid" })

      const created = await hub.request(target.links, "administrator", "POST", {
        ...linkForm,
        password: "correct horse battery",
      })
      const link = created.body.link as { shareId: string }
      expect(created).toMatchObject({
        status: 201,
        body: {
          link: {
            url: `${publicOrigin}/s/${link.shareId}`,
            exportStatus: "pending",
            hasPassword: true,
          },
        },
      })
      expect(JSON.stringify(await prisma.shareLink.findMany())).not.toContain("correct horse")

      const linkPath = `${target.links}/${link.shareId}`
      expect({
        list: (await hub.request(target.links, "reader")).status,
        create: (await hub.request(target.links, "reader", "POST", linkForm)).status,
        password: (
          await hub.request(linkPath, "reader", "PATCH", { password: "a replaced long password" })
        ).status,
        // Read access can revoke only the reader's own links, so another user's link isn't found.
        revoke: (await hub.request(linkPath, "reader", "DELETE")).status,
      }).toEqual({ list: 403, create: 403, password: 403, revoke: 404 })

      // While passwords are required, a link's password can be replaced but not removed.
      expect(await hub.request(linkPath, "administrator", "PATCH", { password: null })).toEqual({
        status: 422,
        body: {
          code: "share_link_password_required",
          error: "Public links need a password of at least 16 characters.",
        },
      })
      expect(
        await hub.request(linkPath, "administrator", "PATCH", {
          password: "a replaced long password",
        }),
      ).toEqual({
        status: 200,
        body: {
          notice: "Password saved. The public link changes when Hub finishes updating it.",
        },
      })
      expect(await hub.request(linkPath, "administrator", "DELETE")).toMatchObject({
        status: 200,
        body: { notice: "Share link revoked." },
      })
      expect(hub.exports.json(`shares/${link.shareId}/policy.json`)).toMatchObject({
        state: "revoked",
      })
    } finally {
      await hub.close()
    }
  })

  it("lets only Hub administrators choose whether public links need a password", async () => {
    const target = await createTarget("ready")
    const administrator = { ...(await createActor("51")), role: "ADMINISTRATOR" as const }
    // The change rechecks the administrator's live Hub session under lock.
    await createAdministratorSession(hashAuthenticationValue("administrator"))
    const member = await createActor("52")
    const hub = await startHub({ administrator, member }, () => Promise.resolve("admin"))
    const settings = "/api/product/sharing-settings"
    const allow = { operation: "allow_optional_passwords", confirmed: true }
    try {
      expect((await hub.request("/api/workspace", "administrator")).body).toMatchObject({
        publicSharingSettingsAvailable: true,
      })
      expect((await hub.request(settings, "administrator")).body).toMatchObject({
        passwordRequirement: "required",
        deploymentControlled: true,
      })
      // The deployment, not an administrator, turns hosted public sharing on or off.
      expect(
        (await hub.request(settings, "administrator", "PATCH", { ...allow, operation: "disable" }))
          .status,
      ).toBe(403)
      expect((await hub.request(target.links, "administrator")).body).toMatchObject({
        passwordRequired: true,
      })
      expect((await hub.request(settings, "member", "PATCH", allow)).status).toBe(403)

      expect(await hub.request(settings, "administrator", "PATCH", allow)).toEqual({
        status: 200,
        body: { notice: "Public links can now be created and kept without a password." },
      })
      expect((await hub.request(settings, "administrator")).body).toMatchObject({
        passwordRequirement: "optional",
      })
      expect((await hub.request(target.links, "administrator")).body).toMatchObject({
        passwordRequired: false,
      })
      const created = await hub.request(target.links, "member", "POST", {
        ...linkForm,
        password: "an optional long password",
      })
      expect(created.status).toBe(201)
      const { shareId } = created.body.link as { shareId: string }
      const removed = await hub.request(`${target.links}/${shareId}`, "member", "PATCH", {
        password: null,
      })
      expect(removed.status).toBe(200)
      expect(removed.body.notice).toMatch(/^Password removed\./)
      expect((await hub.request(target.links, "member", "POST", linkForm)).status).toBe(201)
    } finally {
      await hub.close()
    }
  })

  it("says a Build the private prototype service cannot serve can't be shared publicly", async () => {
    const target = await createTarget(null)
    const administrator = await createActor("51")
    const hub = await startHub({ administrator }, () => Promise.resolve("admin"))
    try {
      expect((await hub.request(target.links, "administrator")).body).toMatchObject({
        selectedBuildShareable: false,
      })
      expect(await hub.request(target.links, "administrator", "POST", linkForm)).toEqual({
        status: 404,
        body: { error: "This Build can't be shared publicly." },
      })
    } finally {
      await hub.close()
    }
  })
})
