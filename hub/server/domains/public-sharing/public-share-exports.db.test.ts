import { createHash, randomUUID } from "node:crypto"
import pino from "pino"
import { describe, expect, it, vi } from "vitest"

import { createAdministratorSession } from "../../../test/database/create-administrator-session"
import { createMemoryPublicShareExportStorage } from "../../../test/public-share-export-storage"
import { Prisma } from "../../generated/prisma/client"
import { prisma } from "../../integrations/prisma"
import type { ArtifactStorage } from "../artifacts/create-artifact-storage/types"
import { digestDistFiles } from "../build-artifacts/digest-dist-files"
import { verifyPublicSharePassword } from "../public-share-export/verify-public-share-password"
import { publicSharePolicySchema } from "../public-share-export/types"
import { revokePrototypeExportLinks } from "../../repositories/public-sharing/revoke-prototype-export-links"
import { configureHostedSharingPolicy } from "./configure-hosted-sharing-policy"
import { createPublicSharingService } from "./create-public-sharing-service"
import { deletePublicShareExportFiles } from "./delete-public-share-export-files"
import { PublicShareExportError } from "./errors"
import { recoverPublicShareExports } from "./recover-public-share-exports"
import { synchronizePublicShareExport } from "./synchronize-public-share-export"

const environment = {
  HUB_APPLICATION_ORIGIN: "https://replica.example.com",
  HUB_AUTHENTICATION_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
}
const publicOrigin = "https://reader.example.net"
const files = {
  "dist/index.html": "<script src='/previews/github/901/1201/assets/app.js'></script>",
  "dist/assets/app.js": "console.log('shared')",
  "dist/assets/copy.js": "console.log('shared')",
  "dist/replica-preview-base.json": '{"base":"/previews/github/901/1201/"}',
}
const logger = pino({ enabled: false })

async function createExportTarget({ ready = true } = {}) {
  const artifacts = new Map<string, Buffer>()
  const repository = await prisma.repository.create({
    data: { githubRepositoryId: 901, defaultBranch: "main", nameWithOwner: "octo/designs" },
  })
  const prototype = await prisma.prototype.create({
    data: { repositoryId: repository.id, branchName: "proto/checkout", startPage: "/cart" },
  })
  const entries = Object.entries(files).map(([path, text]) => {
    const storageKey = randomUUID()
    artifacts.set(storageKey, Buffer.from(text))
    return { kind: "dist" as const, path, storageKey, byteLength: Buffer.byteLength(text) }
  })
  const build = await prisma.build.create({
    data: {
      prototypeId: prototype.id,
      number: 1,
      state: "successful",
      githubWorkflowRunId: 1201,
      privatePreviewState: ready ? "ready" : null,
      distDigest: digestDistFiles(
        entries.map(({ kind, path, storageKey }) => ({
          kind,
          path,
          bytes: artifacts.get(storageKey)!,
        })),
      ),
      artifacts: { create: entries },
    },
  })
  const user = await prisma.user.create({ data: {} })
  const identity = await prisma.externalIdentity.create({
    data: { issuer: "https://github.com", provider: "github", subject: "51", userId: user.id },
  })
  const artifactStorage: ArtifactStorage = {
    isReady: () => Promise.resolve(true),
    read: (key) => {
      const bytes = artifacts.get(key)
      return Promise.resolve(bytes ? { status: "ok", bytes } : { status: "not-found" })
    },
    write: () => Promise.resolve({ status: "unavailable" }),
    delete: () => Promise.resolve({ status: "unavailable" }),
  }
  return { repository, prototype, build, user, identity, artifacts, artifactStorage }
}

async function startSharing(target: Awaited<ReturnType<typeof createExportTarget>>) {
  const exports = createMemoryPublicShareExportStorage()
  const enqueue = vi.fn<(ids: string[]) => Promise<void>>().mockResolvedValue()
  const sharing = await createPublicSharingService(prisma, environment, {
    mode: "hosted",
    exports: { origin: publicOrigin, storage: exports.storage, enqueue, logger },
  })
  function approve() {
    return sharing.hosted!.authorize({
      repositoryId: target.repository.id,
      prototypeId: target.prototype.id,
      viewer: {
        userId: target.user.id,
        sessionProvider: "github",
        externalIdentityId: target.identity.id,
      },
      getRepositoryPermission: () => Promise.resolve("admin"),
    })
  }
  const dependencies = {
    database: prisma,
    artifacts: target.artifactStorage,
    exports: exports.storage,
    logger,
  }
  return {
    sharing,
    exports,
    enqueue,
    dependencies,
    synchronize: (id: string) => synchronizePublicShareExport(dependencies, id),
    deleteFiles: (now?: Date) => deletePublicShareExportFiles(dependencies, now),
    /** Pass null to omit the password that every export link requires. */
    async create(password: string | null = defaultPassword) {
      return sharing.createLink({
        repositoryId: target.repository.id,
        prototypeId: target.prototype.id,
        buildNumber: 1,
        createdById: target.user.id,
        createdByLogin: "octocat",
        label: "Checkout review",
        expiration: "seven_days",
        approval: await approve(),
        ...(password === null ? {} : { password }),
      })
    },
    async revoke(publicId: string) {
      return sharing.revokeLink({
        repositoryId: target.repository.id,
        prototypeId: target.prototype.id,
        publicId,
        approval: await approve(),
      })
    },
    async changePassword(publicId: string, password: string | null) {
      return sharing.changePassword({
        repositoryId: target.repository.id,
        prototypeId: target.prototype.id,
        publicId,
        password,
        approval: await approve(),
      })
    },
    async list() {
      return sharing.listLinks(target.prototype.id, await approve())
    },
  }
}

const defaultPassword = "a default test password"

function sha256(text: string) {
  return createHash("sha256").update(text).digest("hex")
}

describe("public share exports", () => {
  it("copies an eligible Build's files, then its manifest, then its policy, once per link", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)

    const first = await hub.create()
    const second = await hub.create("correct horse battery staple")
    expect(hub.enqueue).toHaveBeenCalledWith([first.id])
    expect((await hub.list()).map(({ exportStatus }) => exportStatus)).toEqual([
      "pending",
      "pending",
    ])
    expect(hub.exports.objects.size).toBe(0)

    await hub.synchronize(first.id)
    await hub.synchronize(second.id)

    const prefix = `shares/${first.publicId}/`
    const writes = hub.exports.writes.filter((key) => key.startsWith(prefix))
    expect(writes.slice(0, 2).sort()).toEqual(
      [
        `${prefix}files/${sha256(files["dist/index.html"])}`,
        `${prefix}files/${sha256(files["dist/assets/app.js"])}`,
      ].sort(),
    )
    expect(writes.slice(2)).toEqual([`${prefix}manifest.json`, `${prefix}policy.json`])
    expect(hub.exports.json(`${prefix}manifest.json`)).toEqual({
      version: 1,
      shareId: first.publicId,
      mount: "/previews/github/901/1201/",
      entry: "/cart",
      files: {
        "assets/app.js": { sha256: sha256(files["dist/assets/app.js"]), size: 21 },
        "assets/copy.js": { sha256: sha256(files["dist/assets/app.js"]), size: 21 },
        "index.html": {
          sha256: sha256(files["dist/index.html"]),
          size: Buffer.byteLength(files["dist/index.html"]),
        },
      },
    })
    const firstPolicy = publicSharePolicySchema.parse(hub.exports.json(`${prefix}policy.json`))
    expect(firstPolicy).toMatchObject({
      version: 1,
      shareId: first.publicId,
      state: "active",
      expiresAt: first.expiresAt.toISOString(),
    })
    expect(firstPolicy.password?.algorithm).toBe("scrypt")
    const protectedPolicy = publicSharePolicySchema.parse(
      hub.exports.json(`shares/${second.publicId}/policy.json`),
    )
    expect(
      await verifyPublicSharePassword("correct horse battery staple", protectedPolicy.password!),
    ).toBe(true)
    expect(hub.exports.objects.has(`shares/${second.publicId}/manifest.json`)).toBe(true)
    const saved = await prisma.shareLink.findMany({ select: { passwordHash: true } })
    expect(JSON.stringify([saved, [...hub.exports.objects.values()].join("")])).not.toContain(
      "correct horse battery staple",
    )
    expect(
      (await hub.list()).map(({ exportStatus, hasPassword }) => ({ exportStatus, hasPassword })),
    ).toEqual([
      { exportStatus: "ready", hasPassword: true },
      { exportStatus: "ready", hasPassword: true },
    ])
  })

  it("refuses Builds the private prototype service cannot serve", async () => {
    const target = await createExportTarget({ ready: false })
    const hub = await startSharing(target)
    const input = { repositoryId: target.repository.id, prototypeId: target.prototype.id }

    expect(await hub.sharing.isShareableBuild({ ...input, buildNumber: 1 })).toBe(false)
    expect(await hub.sharing.listShareableBuilds(input)).toEqual([])
    await expect(hub.create()).rejects.toMatchObject({
      code: "unavailable_build",
      message: "This Build can't be shared publicly.",
    })

    await prisma.build.update({
      where: { id: target.build.id },
      data: { privatePreviewState: "ready" },
    })
    expect(await hub.sharing.isShareableBuild({ ...input, buildNumber: 1 })).toBe(true)
    expect(await hub.sharing.listShareableBuilds(input)).toEqual([1])

    const sibling = await prisma.prototype.create({
      data: { repositoryId: target.repository.id, branchName: "proto/sibling" },
    })
    await prisma.build.create({
      data: {
        prototypeId: sibling.id,
        number: 1,
        state: "successful",
        githubWorkflowRunId: target.build.githubWorkflowRunId,
      },
    })
    expect(await hub.sharing.listShareableBuilds(input)).toEqual([])
  })

  it("stays pending through storage failures, finishes on retry and fails on a conflicting copy", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const link = await hub.create()
    hub.exports.failNext("create", /\/files\//)

    await expect(hub.synchronize(link.id)).rejects.toMatchObject({
      reason: "destination-unavailable",
      permanent: false,
    })
    expect(hub.exports.objects.has(`shares/${link.publicId}/policy.json`)).toBe(false)
    expect((await hub.list())[0]?.exportStatus).toBe("pending")

    await hub.synchronize(link.id)
    await hub.synchronize(link.id)
    expect((await hub.list())[0]?.exportStatus).toBe("ready")

    const conflicting = await hub.create()
    hub.exports.objects.set(
      `shares/${conflicting.publicId}/files/${sha256(files["dist/index.html"])}`,
      Buffer.from("different"),
    )
    const failure = await hub.synchronize(conflicting.id).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(PublicShareExportError)
    expect(failure).toMatchObject({ reason: "destination-conflict", permanent: true })
    expect((await hub.list())[0]).toMatchObject({ id: conflicting.id, exportStatus: "failed" })
    expect(hub.exports.objects.has(`shares/${conflicting.publicId}/policy.json`)).toBe(false)
  })

  it("keeps the first manifest when the start page changes before a retry", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const link = await hub.create()
    hub.exports.failNext("replace", /policy\.json$/)
    await expect(hub.synchronize(link.id)).rejects.toMatchObject({ permanent: false })

    await prisma.prototype.update({
      where: { id: target.prototype.id },
      data: { startPage: "/checkout" },
    })
    await hub.synchronize(link.id)

    expect((await hub.list())[0]?.exportStatus).toBe("ready")
    expect(hub.exports.json(`shares/${link.publicId}/manifest.json`)).toMatchObject({
      entry: "/cart",
    })
  })

  it("revokes export links and refuses pending copies once the prototype's branch is deleted", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const live = await hub.create()
    const pending = await hub.create()
    await hub.synchronize(live.id)
    await prisma.prototype.update({
      where: { id: target.prototype.id },
      data: { branchDeletedAt: new Date() },
    })

    await expect(hub.synchronize(pending.id)).rejects.toMatchObject({
      reason: "ineligible-build",
      permanent: true,
    })
    expect(hub.exports.objects.has(`shares/${pending.publicId}/manifest.json`)).toBe(false)

    const enqueue = vi.fn<(ids: string[]) => Promise<void>>().mockResolvedValue()
    await recoverPublicShareExports(prisma, enqueue)
    expect(enqueue.mock.calls[0]?.[0]).toEqual(expect.arrayContaining([live.id, pending.id]))
    await hub.synchronize(live.id)
    expect(hub.exports.json(`shares/${live.publicId}/policy.json`)).toMatchObject({
      state: "revoked",
    })
  })

  it("revokes export links once the prototype's branch becomes the default branch", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const link = await hub.create()
    await hub.synchronize(link.id)
    await prisma.repository.update({
      where: { id: target.repository.id },
      data: { defaultBranch: "proto/checkout" },
    })

    await recoverPublicShareExports(prisma, () => Promise.resolve())
    await hub.synchronize(link.id)

    expect(hub.exports.json(`shares/${link.publicId}/policy.json`)).toMatchObject({
      state: "revoked",
    })
  })

  it("revokes during the request and keeps retrying when the policy cannot be written", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const revoked = await hub.create()
    const retried = await hub.create()
    await hub.synchronize(revoked.id)
    await hub.synchronize(retried.id)
    hub.enqueue.mockClear()

    expect(await hub.revoke(revoked.publicId)).toBe("revoked")
    expect(hub.exports.json(`shares/${revoked.publicId}/policy.json`)).toMatchObject({
      state: "revoked",
      password: null,
    })

    hub.exports.failNext("replace", /policy\.json$/)
    expect(await hub.revoke(retried.publicId)).toBe("revoking")
    expect(hub.enqueue).toHaveBeenCalledExactlyOnceWith([retried.id])
    expect(hub.exports.json(`shares/${retried.publicId}/policy.json`)).toMatchObject({
      state: "active",
    })
    expect(await hub.list()).toEqual([
      expect.objectContaining({ id: retried.id, exportStatus: "revoking" }),
    ])

    await hub.synchronize(retried.id)
    expect(hub.exports.json(`shares/${retried.publicId}/policy.json`)).toMatchObject({
      state: "revoked",
    })
    expect(await hub.list()).toEqual([])
    expect(await hub.revoke(retried.publicId)).toBe(false)
  })

  it("publishes revocations made by deleting a prototype and reports a policy it could not write", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const published = await hub.create()
    const retried = await hub.create()
    await hub.synchronize(published.id)
    await hub.synchronize(retried.id)
    hub.enqueue.mockClear()

    const revokedIds = await prisma.$transaction((transaction) =>
      revokePrototypeExportLinks(transaction, target.prototype.id, new Date()),
    )
    expect(revokedIds.toSorted()).toEqual([published.id, retried.id].toSorted())

    hub.exports.failNext("replace", /policy\.json$/)
    expect(await hub.sharing.publishRevocations(revokedIds)).toBe("revoking")
    expect(hub.enqueue).toHaveBeenCalledOnce()
    const pendingId = hub.enqueue.mock.calls[0]![0][0]!
    const pending = pendingId === published.id ? published : retried
    const written = pendingId === published.id ? retried : published
    expect(hub.exports.json(`shares/${written.publicId}/policy.json`)).toMatchObject({
      state: "revoked",
    })
    expect(hub.exports.json(`shares/${pending.publicId}/policy.json`)).toMatchObject({
      state: "active",
    })

    expect(await hub.sharing.publishRevocations([pendingId])).toBe("revoked")
    expect(hub.exports.json(`shares/${pending.publicId}/policy.json`)).toMatchObject({
      state: "revoked",
    })
  })

  it("refuses export links without a password or with one shorter than 16 characters", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)

    await expect(hub.create(null)).rejects.toMatchObject({ code: "password_required" })
    await expect(hub.create("")).rejects.toMatchObject({ code: "password_required" })
    await expect(hub.create("fifteen-chars15")).rejects.toMatchObject({
      code: "invalid_password",
    })
    expect(await prisma.shareLink.count()).toBe(0)
    const link = await hub.create("sixteen-chars-16")
    await expect(hub.changePassword(link.publicId, "fifteen-chars15")).rejects.toMatchObject({
      code: "invalid_password",
    })
  })

  it("replaces passwords, rewriting the policy each time", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const link = await hub.create()
    await hub.synchronize(link.id)
    const key = `shares/${link.publicId}/policy.json`

    expect(await hub.changePassword(link.publicId, "a new long password")).toBe("written")
    const policy = publicSharePolicySchema.parse(hub.exports.json(key))
    expect(await verifyPublicSharePassword("a new long password", policy.password!)).toBe(true)

    hub.exports.failNext("replace", /policy\.json$/)
    expect(await hub.changePassword(link.publicId, "another long password")).toBe("pending")
    expect((await hub.list())[0]).toMatchObject({ exportStatus: "updating", hasPassword: true })
    const unchanged = publicSharePolicySchema.parse(hub.exports.json(key))
    expect(await verifyPublicSharePassword("a new long password", unchanged.password!)).toBe(true)

    await hub.synchronize(link.id)
    const replaced = publicSharePolicySchema.parse(hub.exports.json(key))
    expect(await verifyPublicSharePassword("another long password", replaced.password!)).toBe(true)
    expect((await hub.list())[0]).toMatchObject({ exportStatus: "ready", hasPassword: true })

    await hub.revoke(link.publicId)
    await expect(hub.changePassword(link.publicId, "another password!")).rejects.toMatchObject({
      code: "not_found",
    })
  })

  it("keeps links without a password only while an administrator allows that", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const { membershipId: actorMembershipId, sessionDigest } = await createAdministratorSession()
    async function settings() {
      return (await hub.sharing.getSettings()).passwordRequirement
    }
    expect(await settings()).toBe("required")

    await hub.sharing.changePasswordRequirement({ requirement: "optional", sessionDigest })
    expect(await settings()).toBe("optional")
    const open = await hub.create(null)
    const protectedLink = await hub.create()
    await hub.synchronize(open.id)
    await hub.synchronize(protectedLink.id)
    const openKey = `shares/${open.publicId}/policy.json`
    const protectedKey = `shares/${protectedLink.publicId}/policy.json`
    expect(hub.exports.json(openKey)).toMatchObject({ password: null, passwordOptional: true })
    expect(await hub.changePassword(protectedLink.publicId, null)).toBe("written")
    expect(hub.exports.json(protectedKey)).toMatchObject({
      password: null,
      passwordOptional: true,
    })

    // Hub rewrites the affected policies during the request, without waiting for a worker.
    hub.exports.failNext("replace", new RegExp(`${protectedLink.publicId}/policy\\.json$`))
    hub.enqueue.mockClear()
    await hub.sharing.changePasswordRequirement({ requirement: "required", sessionDigest })
    expect(hub.exports.json(openKey)).not.toHaveProperty("passwordOptional")
    expect(hub.enqueue).toHaveBeenCalledExactlyOnceWith([protectedLink.id])
    expect(
      Object.fromEntries((await hub.list()).map(({ id, exportStatus }) => [id, exportStatus])),
    ).toEqual({ [open.id]: "ready", [protectedLink.id]: "updating" })
    await hub.synchronize(protectedLink.id)
    expect(hub.exports.json(protectedKey)).not.toHaveProperty("passwordOptional")
    expect(hub.exports.json(openKey)).toMatchObject({ state: "active", password: null })
    await expect(hub.changePassword(protectedLink.publicId, null)).rejects.toMatchObject({
      code: "password_required",
    })
    await expect(
      hub.sharing.changePasswordRequirement({ requirement: "required", sessionDigest }),
    ).rejects.toMatchObject({ code: "state_changed" })

    await expect(hub.changePassword(protectedLink.publicId, "")).rejects.toMatchObject({
      code: "invalid_password",
    })

    await hub.sharing.changePasswordRequirement({ requirement: "optional", sessionDigest })
    expect(hub.exports.json(openKey)).toMatchObject({ password: null, passwordOptional: true })
    // A replacement can't be blank, even while passwords are optional; null removes one.
    await expect(hub.changePassword(protectedLink.publicId, "")).rejects.toMatchObject({
      code: "invalid_password",
    })
    expect(
      await prisma.securityAudit.findMany({
        where: { action: "public_sharing.password_requirement.changed" },
        orderBy: { createdAt: "asc" },
        select: { context: true },
      }),
    ).toEqual(
      ["optional", "required", "optional"].map((requirement) => ({
        context: { actorMembershipId, requirement },
      })),
    )
  })

  it("applies a requirement change once when administrators submit it together, and only for a live administrator", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const { sessionDigest } = await createAdministratorSession()
    function change() {
      return hub.sharing.changePasswordRequirement({ requirement: "optional", sessionDigest })
    }

    const results = await Promise.allSettled([change(), change()])
    expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"])
    expect(results.find(({ status }) => status === "rejected")).toMatchObject({
      reason: { code: "state_changed" },
    })
    expect(
      await prisma.securityAudit.count({
        where: { action: "public_sharing.password_requirement.changed" },
      }),
    ).toBe(1)

    await prisma.hubSession.updateMany({
      where: { digest: sessionDigest },
      data: { endedAt: new Date() },
    })
    await expect(
      hub.sharing.changePasswordRequirement({ requirement: "required", sessionDigest }),
    ).rejects.toMatchObject({ code: "forbidden" })
    expect((await hub.sharing.getSettings()).passwordRequirement).toBe("optional")
  })

  it("adds a password to an export link created before passwords were required", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const link = await hub.create()
    await prisma.shareLink.update({ where: { id: link.id }, data: { passwordHash: Prisma.DbNull } })
    await hub.synchronize(link.id)
    const key = `shares/${link.publicId}/policy.json`
    expect(hub.exports.json(key)).toMatchObject({ state: "active", password: null })
    expect((await hub.list())[0]).toMatchObject({ exportStatus: "ready", hasPassword: false })

    expect(await hub.changePassword(link.publicId, "an added long password")).toBe("written")
    const policy = publicSharePolicySchema.parse(hub.exports.json(key))
    expect(await verifyPublicSharePassword("an added long password", policy.password!)).toBe(true)
    expect((await hub.list())[0]).toMatchObject({ exportStatus: "ready", hasPassword: true })
  })

  it("rewrites a policy that a newer change overtook while it was being written", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const link = await hub.create()
    const key = `shares/${link.publicId}/policy.json`
    let revokeDuringWrite = true
    hub.exports.beforeWrite(async (written) => {
      if (written !== key || !revokeDuringWrite) return
      revokeDuringWrite = false
      // Another Hub instance revokes the link in the database before this active policy lands.
      await prisma.shareLink.update({
        where: { id: link.id },
        data: { revokedAt: new Date(), exportState: "revoking", policyRevision: { increment: 1 } },
      })
    })

    await hub.synchronize(link.id)

    expect(hub.exports.json(key)).toMatchObject({ state: "revoked" })
    expect(
      await prisma.shareLink.findUniqueOrThrow({
        where: { id: link.id },
        select: { exportState: true, policyRevision: true, writtenPolicyRevision: true },
      }),
    ).toEqual({ exportState: "revoked", policyRevision: 1, writtenPolicyRevision: 1 })
  })

  it("never lets a slower writer replace a revocation that finished first", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const link = await hub.create()
    await hub.synchronize(link.id)
    const key = `shares/${link.publicId}/policy.json`
    let revokeFirst = true
    hub.exports.beforeWrite(async (written) => {
      if (written !== key || !revokeFirst) return
      revokeFirst = false
      // Another Hub instance revokes the link and confirms its policy before this write lands.
      expect(await hub.revoke(link.publicId)).toBe("revoked")
    })

    expect(await hub.changePassword(link.publicId, "a new long password")).toBe("written")
    // The revocation won outright, and the password change found nothing left to write.
    expect(hub.exports.json(key)).toMatchObject({ state: "revoked", password: null })
    expect(hub.exports.revision(key)).toBe("2")
    expect(
      await prisma.shareLink.findUniqueOrThrow({
        where: { id: link.id },
        select: { exportState: true, writtenPolicyRevision: true },
      }),
    ).toEqual({ exportState: "revoked", writtenPolicyRevision: 2 })
  })

  it("confirms a policy that landed before its writer could record it", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const link = await hub.create()
    await hub.synchronize(link.id)
    let stopAfterWrite = true
    hub.exports.afterReplace(() => {
      if (!stopAfterWrite) return
      stopAfterWrite = false
      // The revocation write lands, but the writer stops before confirming it.
      throw new Error("Writer stopped")
    })
    expect(await hub.revoke(link.publicId)).toBe("revoking")
    const key = `shares/${link.publicId}/policy.json`
    expect(hub.exports.json(key)).toMatchObject({ state: "revoked" })
    const writes = hub.exports.writes.length
    const enqueue = vi.fn<(ids: string[]) => Promise<void>>().mockResolvedValue()

    await recoverPublicShareExports(prisma, enqueue)
    expect(enqueue).toHaveBeenCalledExactlyOnceWith([link.id])
    await hub.synchronize(link.id)

    // Recovery found the landed policy and recorded it without writing again.
    expect(hub.exports.writes).toHaveLength(writes)
    expect((await hub.list()).map(({ id }) => id)).not.toContain(link.id)
  })

  it("writes the revoked policy of a bulk revocation even when the active policy has its revision", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const link = await hub.create()
    await hub.synchronize(link.id)
    let stopAfterWrite = true
    hub.exports.afterReplace(() => {
      if (!stopAfterWrite) return
      stopAfterWrite = false
      throw new Error("Writer stopped")
    })
    // A password change lands its active policy but is never confirmed.
    expect(await hub.changePassword(link.publicId, "a new long password")).toBe("pending")
    // Disabling the hosted policy revokes the link without advancing its revision.
    await configureHostedSharingPolicy(prisma, false)

    await hub.synchronize(link.id)

    const key = `shares/${link.publicId}/policy.json`
    expect(hub.exports.json(key)).toMatchObject({ state: "revoked", password: null })
    expect(
      await prisma.shareLink.findUniqueOrThrow({
        where: { id: link.id },
        select: { exportState: true, policyRevision: true, writtenPolicyRevision: true },
      }),
    ).toEqual({ exportState: "revoked", policyRevision: 1, writtenPolicyRevision: 1 })
  })

  it("completes a revocation that cleanup reached before its policy was confirmed", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const link = await hub.create()
    await hub.synchronize(link.id)
    hub.exports.failNext("replace", /policy\.json$/)
    expect(await hub.revoke(link.publicId)).toBe("revoking")

    expect(await hub.deleteFiles(new Date(Date.now() + 2 * 60 * 60_000))).toBe(1)

    expect(
      await prisma.shareLink.findUniqueOrThrow({
        where: { id: link.id },
        select: { exportState: true },
      }),
    ).toEqual({ exportState: "revoked" })
    expect(await hub.list()).toEqual([])
    expect(hub.exports.objects.size).toBe(0)
  })

  it("rewrites a shortened deadline even after it has passed, and fails copies that expired", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const active = await hub.create()
    const pending = await hub.create()
    await hub.synchronize(active.id)
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60_000)
    await prisma.shareLink.updateMany({
      where: { id: { in: [active.id, pending.id] } },
      data: { createdAt: twoDaysAgo },
    })

    await createPublicSharingService(
      prisma,
      { ...environment, HUB_SHARE_LINK_MAX_DAYS: "1" },
      {
        mode: "hosted",
        exports: {
          origin: publicOrigin,
          storage: hub.exports.storage,
          enqueue: () => Promise.resolve(),
          logger,
        },
      },
    )
    const enqueue = vi.fn<(ids: string[]) => Promise<void>>().mockResolvedValue()
    await recoverPublicShareExports(prisma, enqueue)
    expect(enqueue.mock.calls[0]?.[0]).toEqual(expect.arrayContaining([active.id, pending.id]))
    await hub.synchronize(active.id)
    await hub.synchronize(pending.id)

    const deadline = new Date(twoDaysAgo.getTime() + 24 * 60 * 60_000).toISOString()
    expect(hub.exports.json(`shares/${active.publicId}/policy.json`)).toMatchObject({
      state: "active",
      expiresAt: deadline,
    })
    expect(hub.exports.json(`shares/${pending.publicId}/policy.json`)).toMatchObject({
      state: "revoked",
    })
    expect(hub.exports.objects.has(`shares/${pending.publicId}/manifest.json`)).toBe(false)
  })

  it("recovers revocations first and moves attempted links to the back of the queue", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const [first, second, third] = [await hub.create(), await hub.create(), await hub.create()]
    await hub.synchronize(third.id)
    hub.exports.failNext("replace", /policy\.json$/)
    expect(await hub.revoke(third.publicId)).toBe("revoking")
    const enqueue = vi.fn<(ids: string[]) => Promise<void>>().mockResolvedValue()

    await recoverPublicShareExports(prisma, enqueue, new Date(), 2)
    await recoverPublicShareExports(prisma, enqueue, new Date(), 2)

    const [firstRun, secondRun] = enqueue.mock.calls.map(([ids]) => ids)
    expect(firstRun?.[0]).toBe(third.id)
    const waiting = [first.id, second.id].find((id) => !firstRun?.includes(id))
    expect(secondRun).toEqual([third.id, waiting])
  })

  it("revokes links that a policy change revoked outside a request and re-enqueues unfinished work", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const active = await hub.create()
    const pending = await hub.create()
    await hub.synchronize(active.id)
    const enqueue = vi.fn<(ids: string[]) => Promise<void>>().mockResolvedValue()

    expect(await recoverPublicShareExports(prisma, enqueue)).toBe(1)
    expect(enqueue).toHaveBeenCalledExactlyOnceWith([pending.id])

    await configureHostedSharingPolicy(prisma, false)
    enqueue.mockClear()
    expect(await recoverPublicShareExports(prisma, enqueue)).toBe(2)
    expect(enqueue.mock.calls[0]?.[0]).toEqual(expect.arrayContaining([active.id, pending.id]))

    await hub.synchronize(active.id)
    await hub.synchronize(pending.id)
    expect(hub.exports.json(`shares/${active.publicId}/policy.json`)).toMatchObject({
      state: "revoked",
    })
    expect(hub.exports.json(`shares/${pending.publicId}/policy.json`)).toMatchObject({
      state: "revoked",
    })
    expect(hub.exports.objects.has(`shares/${pending.publicId}/manifest.json`)).toBe(false)
    enqueue.mockClear()
    expect(await recoverPublicShareExports(prisma, enqueue)).toBe(0)
  })

  it("fails an export that is still pending an hour after creation", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const link = await hub.create()
    const enqueue = vi.fn<(ids: string[]) => Promise<void>>().mockResolvedValue()

    await recoverPublicShareExports(prisma, enqueue, new Date(Date.now() + 61 * 60_000))

    expect((await hub.list())[0]).toMatchObject({ id: link.id, exportStatus: "failed" })
    expect(enqueue).toHaveBeenCalledExactlyOnceWith([link.id])
    await hub.synchronize(link.id)
    expect(hub.exports.json(`shares/${link.publicId}/policy.json`)).toMatchObject({
      state: "revoked",
    })
    expect(hub.exports.objects.has(`shares/${link.publicId}/manifest.json`)).toBe(false)
  })

  it("replaces the active policy of an export that timed out while its worker was publishing", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const link = await hub.create()
    const key = `shares/${link.publicId}/policy.json`
    let timeOut = true
    hub.exports.beforeWrite(async (written) => {
      if (written !== key || !timeOut) return
      timeOut = false
      // The recovery sweep fails the export just before the worker's active policy lands.
      await recoverPublicShareExports(
        prisma,
        () => Promise.resolve(),
        new Date(Date.now() + 61 * 60_000),
      )
    })

    await hub.synchronize(link.id)

    expect(hub.exports.json(key)).toMatchObject({ state: "revoked", password: null })
    expect(hub.exports.revision(key)).toBe("1")
    expect(
      await prisma.shareLink.findUniqueOrThrow({
        where: { id: link.id },
        select: { exportState: true, policyRevision: true, writtenPolicyRevision: true },
      }),
    ).toEqual({ exportState: "failed", policyRevision: 1, writtenPolicyRevision: 1 })
  })

  it("deletes copied files after revocation, failure or expiry and keeps the records", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const revoked = await hub.create()
    const expired = await hub.create()
    const partial = await hub.create()
    const live = await hub.create()
    for (const { id } of [revoked, expired, live]) await hub.synchronize(id)
    hub.exports.failNext("create", /manifest\.json$/, 5)
    await expect(hub.synchronize(partial.id)).rejects.toThrow()
    await prisma.shareLink.update({ where: { id: partial.id }, data: { exportState: "failed" } })
    await hub.revoke(revoked.publicId)
    const ended = new Date(Date.now() - 2 * 60 * 60_000)
    await prisma.shareLink.update({ where: { id: revoked.id }, data: { revokedAt: ended } })
    await prisma.shareLink.update({
      where: { id: expired.id },
      data: { createdAt: new Date(ended.getTime() - 60_000), expiresAt: ended },
    })

    expect(await hub.deleteFiles()).toBe(2)
    expect(await hub.deleteFiles(new Date(Date.now() + 2 * 60 * 60_000))).toBe(1)

    const remaining = [...hub.exports.objects.keys()]
    expect(remaining.every((key) => key.startsWith(`shares/${live.publicId}/`))).toBe(true)
    expect(remaining).toHaveLength(4)
    const records = await prisma.shareLink.findMany({
      where: { id: { in: [revoked.id, expired.id, partial.id] } },
      select: { filesDeletedAt: true },
    })
    expect(records).toHaveLength(3)
    expect(records.every(({ filesDeletedAt }) => filesDeletedAt)).toBe(true)
    expect(await hub.deleteFiles(new Date(Date.now() + 2 * 60 * 60_000))).toBe(0)
  })

  it("deletes every object under a share's prefix, even without a manifest or source files", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const link = await hub.create()
    hub.exports.failNext("create", /manifest\.json$/, 5)
    await expect(hub.synchronize(link.id)).rejects.toThrow()
    target.artifacts.clear()
    const stray = `shares/${link.publicId}/files/${"0".repeat(64)}`
    hub.exports.objects.set(stray, Buffer.from("left by an earlier attempt"))
    await hub.revoke(link.publicId)
    const later = new Date(Date.now() + 2 * 60 * 60_000)

    hub.exports.failNext("list", /^shares\//)
    expect(await hub.deleteFiles(later)).toBe(0)
    expect(
      (await prisma.shareLink.findUniqueOrThrow({ where: { id: link.id } })).filesDeletedAt,
    ).toBeNull()

    expect(await hub.deleteFiles(later)).toBe(1)
    expect([...hub.exports.objects.keys()].filter((key) => key.includes(link.publicId))).toEqual([])
  })

  it("keeps deleting past links that fail until the run's budget ends", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const links = [await hub.create(), await hub.create(), await hub.create()]
    for (const { id, publicId } of links) {
      await hub.synchronize(id)
      await hub.revoke(publicId)
    }
    const [blocked] = [...links].sort((left, right) => (left.id < right.id ? -1 : 1))
    hub.exports.failNext("delete", new RegExp(`${blocked!.publicId}/policy\\.json$`))

    expect(
      await deletePublicShareExportFiles(hub.dependencies, new Date(Date.now() + 2 * 60 * 60_000), {
        batchSize: 1,
        budgetMs: 60_000,
      }),
    ).toBe(2)
    expect(await prisma.shareLink.findUniqueOrThrow({ where: { id: blocked!.id } })).toMatchObject({
      filesDeletedAt: null,
    })
  })

  it("drains while sharing is off: writes revocations and deletes files but never copies", async () => {
    const target = await createExportTarget()
    const hub = await startSharing(target)
    const active = await hub.create()
    const pending = await hub.create()
    await hub.synchronize(active.id)
    const drain = {
      database: prisma,
      exports: hub.exports.storage,
      logger,
      drain: true,
    }

    // Starting Hub without enabled exports revokes their links, even with legacy sharing on.
    await createPublicSharingService(
      prisma,
      {
        ...environment,
        HUB_HOSTED_PUBLIC_SHARING_ENABLED: "true",
        HUB_PREVIEW_ORIGIN: "https://preview.example.net",
      },
      { mode: "hosted" },
    )
    await recoverPublicShareExports(prisma, () => Promise.resolve())
    await synchronizePublicShareExport(drain, active.id)
    await synchronizePublicShareExport(drain, pending.id)

    expect(hub.exports.json(`shares/${active.publicId}/policy.json`)).toMatchObject({
      state: "revoked",
    })
    expect(hub.exports.objects.has(`shares/${pending.publicId}/manifest.json`)).toBe(false)
    expect(await deletePublicShareExportFiles(drain, new Date(Date.now() + 2 * 60 * 60_000))).toBe(
      2,
    )
    expect(hub.exports.objects.size).toBe(0)
  })

  it("leaves legacy links on the legacy backend and never serves export links there", async () => {
    const target = await createExportTarget()
    const legacy = await prisma.shareLink.create({
      data: {
        buildId: target.build.id,
        prototypeId: target.prototype.id,
        createdById: target.user.id,
        createdByExternalIdentityId: target.identity.id,
        createdByLogin: "octocat",
        label: "Earlier link",
        expiresAt: new Date(Date.now() + 24 * 60 * 60_000),
        publicId: randomUUID(),
      },
    })
    const before = await prisma.shareLink.findUniqueOrThrow({ where: { id: legacy.id } })
    const hub = await startSharing(target)
    const exported = await hub.create()
    await hub.synchronize(exported.id)
    await recoverPublicShareExports(prisma, () => Promise.resolve())

    expect(await prisma.shareLink.findUniqueOrThrow({ where: { id: legacy.id } })).toEqual(before)
    expect((await hub.list()).map(({ backend, exportStatus }) => [backend, exportStatus])).toEqual([
      ["export", "ready"],
      ["legacy", null],
    ])
    expect(await hub.sharing.readPublicLink(exported.publicId)).toBeNull()
    expect(await hub.sharing.readAvailableLink(exported.id, target.build.id)).toBeNull()
    expect([...hub.exports.objects.keys()].some((key) => key.includes(legacy.publicId))).toBe(false)
    expect(await hub.revoke(legacy.publicId)).toBe("revoked")
    expect(
      await prisma.shareLink.findUniqueOrThrow({
        where: { id: legacy.id },
        select: { backend: true, exportState: true, policyRevision: true },
      }),
    ).toEqual({ backend: "legacy", exportState: null, policyRevision: 0 })
  })

  it("rejects export data on legacy links in the database", async () => {
    const target = await createExportTarget()
    const data: Prisma.ShareLinkUncheckedCreateInput = {
      buildId: target.build.id,
      prototypeId: target.prototype.id,
      createdById: target.user.id,
      createdByLogin: "octocat",
      label: "Invalid",
      expiresAt: new Date(Date.now() + 60_000),
      publicId: randomUUID(),
    }

    await expect(
      prisma.shareLink.create({ data: { ...data, exportState: "pending" } }),
    ).rejects.toThrow(/share_links_backend_check/)
    await expect(
      prisma.shareLink.create({ data: { ...data, backend: "export", exportState: "pending" } }),
    ).rejects.toThrow(/share_links_backend_check/)
  })
})
