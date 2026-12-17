import { randomUUID } from "node:crypto"
import { describe, expect, it, vi } from "vitest"

import type { GitHubReviewDirectory } from "../../../integrations/github/create-review-directory/types"
import { prisma } from "../../../integrations/prisma"
import { advanceGitHubRepositoryAccessState } from "../../../repositories/github-repository-access-states/advance-github-repository-access-state"
import { hostedPublicSharingSettingKey } from "../../../utils/public-sharing-setting-key"
import { createPublicSharingService } from "../create-public-sharing-service"
import { recoverPublicShareExports } from "../recover-public-share-exports"
import { createReviewSharingDirectory } from "."

async function createIdentity(subject: string, provider = "github", issuer = "https://github.com") {
  const user = await prisma.user.create({ data: {} })
  return prisma.externalIdentity.create({ data: { userId: user.id, provider, issuer, subject } })
}

async function createTarget(githubRepositoryId: bigint) {
  const repository = await prisma.repository.create({
    data: { githubRepositoryId, defaultBranch: "main", nameWithOwner: "sandbox/renamed" },
  })
  const prototype = await prisma.prototype.create({
    data: { repositoryId: repository.id, branchName: "prototype/review" },
  })
  const build = await prisma.build.create({
    data: { prototypeId: prototype.id, number: 1, state: "successful" },
  })
  return { repositoryId: repository.id, prototypeId: prototype.id, buildId: build.id }
}

function createLink(
  identity: Awaited<ReturnType<typeof createIdentity>>,
  target: Awaited<ReturnType<typeof createTarget>>,
  backend: "legacy" | "export" = "legacy",
) {
  return prisma.shareLink.create({
    data: {
      prototypeId: target.prototypeId,
      buildId: target.buildId,
      createdById: identity.userId,
      createdByExternalIdentityId: identity.id,
      createdByLogin: "same-login",
      publicId: randomUUID(),
      label: "Review",
      expiresAt: new Date(Date.now() + 60_000),
      backend,
      ...(backend === "export" ? { exportState: "active", writtenPolicyRevision: 0 } : {}),
    },
  })
}

async function enableSharing() {
  return prisma.sharingSetting.upsert({
    where: { key: hostedPublicSharingSettingKey },
    create: { key: hostedPublicSharingSettingKey, publicSharingEnabled: true },
    update: { publicSharingEnabled: true },
  })
}

function directoryWith(canRead: GitHubReviewDirectory["canRead"]) {
  return createReviewSharingDirectory(prisma, { canRead, find: vi.fn(), search: vi.fn() })
}

describe("createReviewSharingDirectory()", () => {
  it("revokes only the immutable GitHub creator's repository links, invalidates approvals, and queues exported revocations", async () => {
    const sharing = await createPublicSharingService(
      prisma,
      {
        HUB_APPLICATION_ORIGIN: "https://hub.example.com",
        HUB_HOSTED_PUBLIC_SHARING_ENABLED: "true",
      },
      { mode: "hosted" },
    )
    const identity = await createIdentity("501")
    const otherCreator = await createIdentity("502")
    const otherIssuer = await createIdentity("501", "github", "https://github.example.com")
    const otherProvider = await createIdentity("501", "entra")
    const target = await createTarget(42n)
    const otherRepository = await createTarget(43n)
    const revoked = await createLink(identity, target)
    const exported = await createLink(identity, target, "export")
    const retained = await Promise.all([
      createLink(identity, otherRepository),
      createLink(otherCreator, target),
      createLink(otherIssuer, target),
      createLink(otherProvider, target),
    ])
    const approval = await sharing.hosted!.authorize({
      repositoryId: target.repositoryId,
      prototypeId: target.prototypeId,
      viewer: {
        userId: identity.userId,
        externalIdentityId: identity.id,
        sessionProvider: "github",
      },
      getRepositoryPermission: () => Promise.resolve("write"),
    })
    const directory = directoryWith(async (_repository, _login, _githubId, _signal, onDenied) => {
      await onDenied!()
      return false
    })

    await expect(directory.canRead(42n, "renamed-login", 501)).resolves.toBe(false)

    const links = await prisma.shareLink.findMany({ select: { id: true, revokedAt: true } })
    expect(
      links
        .filter(({ revokedAt }) => revokedAt)
        .map(({ id }) => id)
        .sort(),
    ).toEqual([revoked.id, exported.id].sort())
    expect(
      links
        .filter(({ revokedAt }) => !revokedAt)
        .map(({ id }) => id)
        .sort(),
    ).toEqual(retained.map(({ id }) => id).sort())
    await expect(sharing.listLinks(target.prototypeId, approval)).rejects.toMatchObject({
      code: "policy_changed",
    })
    const enqueue = vi.fn<(ids: string[]) => Promise<void>>().mockResolvedValue()
    await recoverPublicShareExports(prisma, enqueue)
    expect(enqueue).toHaveBeenCalledExactlyOnceWith([exported.id])
    expect(await prisma.shareLink.findUniqueOrThrow({ where: { id: exported.id } })).toMatchObject({
      exportState: "revoking",
    })
  })

  it("does not mistake an ordinary denied read for confirmed loss", async () => {
    const policy = await enableSharing()
    const identity = await createIdentity("501")
    const target = await createTarget(42n)
    const link = await createLink(identity, target)
    const directory = directoryWith(() => Promise.resolve(false))

    await expect(directory.canRead(42n, "same-login", 501)).resolves.toBe(false)

    expect(await prisma.shareLink.findUniqueOrThrow({ where: { id: link.id } })).toMatchObject({
      revokedAt: null,
    })
    expect(
      await prisma.sharingSetting.findUniqueOrThrow({ where: { id: policy.id } }),
    ).toMatchObject({
      revision: policy.revision,
    })
  })

  it("revokes every creator's links when several repository denials overlap under one policy", async () => {
    await enableSharing()
    const creators = await Promise.all(
      Array.from({ length: 5 }, async (_, index) => {
        const githubId = 501 + index
        const repositoryId = BigInt(42 + index)
        const identity = await createIdentity(String(githubId))
        const target = await createTarget(repositoryId)
        const link = await createLink(identity, target)
        return { githubId, repositoryId, link }
      }),
    )
    let release!: () => void
    const allChecking = new Promise<void>((resolve) => {
      release = resolve
    })
    const canRead = vi.fn<GitHubReviewDirectory["canRead"]>(
      async (_repository, _login, _githubId, _signal, onDenied) => {
        if (canRead.mock.calls.length === creators.length) release()
        await allChecking
        await onDenied!()
        return false
      },
    )
    const directory = directoryWith(canRead)

    const results = await Promise.allSettled(
      creators.map(({ repositoryId, githubId }) =>
        directory.canRead(repositoryId, `creator-${githubId}`, githubId),
      ),
    )

    expect(results).toEqual(creators.map(() => ({ status: "fulfilled", value: false })))
    const initialKey = canRead.mock.calls[0]![5]
    expect(initialKey).toBeDefined()
    expect(canRead.mock.calls.slice(0, creators.length).map((call) => call[5])).toEqual(
      creators.map(() => initialKey),
    )
    expect(
      creators.filter(
        ({ repositoryId }) =>
          canRead.mock.calls.filter((call) => call[0] === repositoryId).length > 1,
      ),
    ).toHaveLength(creators.length - 1)
    for (const call of canRead.mock.calls.slice(creators.length)) {
      expect(call[5]).not.toEqual(initialKey)
    }
    expect(
      await prisma.shareLink.count({
        where: { id: { in: creators.map(({ link }) => link.id) }, revokedAt: { not: null } },
      }),
    ).toBe(creators.length)
  })

  it.each(["policy", "repository access"] as const)(
    "rechecks permission without applying a stale denial after a %s revision change",
    async (changed) => {
      const policy = await enableSharing()
      const identity = await createIdentity("501")
      const target = await createTarget(42n)
      const link = await createLink(identity, target)
      const canRead = vi
        .fn<GitHubReviewDirectory["canRead"]>()
        .mockImplementationOnce(async (_repository, _login, _githubId, _signal, onDenied) => {
          if (changed === "policy") {
            await prisma.sharingSetting.update({
              where: { id: policy.id },
              data: { revision: { increment: 1 } },
            })
          } else {
            await advanceGitHubRepositoryAccessState(prisma)
          }
          await onDenied!()
          return false
        })
        .mockResolvedValue(true)
      const directory = directoryWith(canRead)

      await expect(directory.canRead(42n, "same-login", 501)).resolves.toBe(true)
      expect(await prisma.shareLink.findUniqueOrThrow({ where: { id: link.id } })).toMatchObject({
        revokedAt: null,
      })
      expect(
        await prisma.sharingSetting.findUniqueOrThrow({ where: { id: policy.id } }),
      ).toMatchObject({
        revision: policy.revision + (changed === "policy" ? 1 : 0),
      })
      expect(canRead).toHaveBeenCalledTimes(2)
      const [oldKey, currentKey] = canRead.mock.calls.map((call) => call[5])
      expect(oldKey).toBeDefined()
      expect(currentKey).not.toEqual(oldKey)
    },
  )

  it("does not revoke links if sharing was disabled when the provider check began", async () => {
    const policy = await enableSharing()
    await prisma.sharingSetting.update({
      where: { id: policy.id },
      data: { publicSharingEnabled: false },
    })
    const identity = await createIdentity("501")
    const target = await createTarget(42n)
    const link = await createLink(identity, target)
    const directory = directoryWith(async (_repository, _login, _githubId, _signal, onDenied) => {
      await onDenied!()
      return false
    })

    await expect(directory.canRead(42n, "same-login", 501)).resolves.toBe(false)
    expect(await prisma.shareLink.findUniqueOrThrow({ where: { id: link.id } })).toMatchObject({
      revokedAt: null,
    })
  })

  it("rechecks permission and revokes links if sharing is enabled during the provider check", async () => {
    const policy = await enableSharing()
    await prisma.sharingSetting.update({
      where: { id: policy.id },
      data: { publicSharingEnabled: false },
    })
    const identity = await createIdentity("501")
    const target = await createTarget(42n)
    const link = await createLink(identity, target)
    const canRead = vi.fn<GitHubReviewDirectory["canRead"]>(
      async (_repository, _login, _githubId, _signal, onDenied) => {
        if (canRead.mock.calls.length === 1) {
          await prisma.sharingSetting.update({
            where: { id: policy.id },
            data: { publicSharingEnabled: true, revision: { increment: 1 } },
          })
        }
        await onDenied!()
        return false
      },
    )
    const directory = directoryWith(canRead)

    await expect(directory.canRead(42n, "same-login", 501)).resolves.toBe(false)
    expect(canRead).toHaveBeenCalledTimes(2)
    const [staleKey, freshKey] = canRead.mock.calls.map((call) => call[5])
    expect(freshKey).not.toEqual(staleKey)
    expect(
      (await prisma.shareLink.findUniqueOrThrow({ where: { id: link.id } })).revokedAt,
    ).not.toBeNull()
  })

  it("stops without retrying when sharing is disabled during the provider check", async () => {
    const policy = await enableSharing()
    const identity = await createIdentity("501")
    const target = await createTarget(42n)
    const link = await createLink(identity, target)
    const canRead = vi.fn<GitHubReviewDirectory["canRead"]>(
      async (_repository, _login, _githubId, _signal, onDenied) => {
        await prisma.sharingSetting.update({
          where: { id: policy.id },
          data: { publicSharingEnabled: false, revision: { increment: 1 } },
        })
        await onDenied!()
        return false
      },
    )
    const directory = directoryWith(canRead)

    await expect(directory.canRead(42n, "same-login", 501)).rejects.toMatchObject({
      code: "disabled",
    })
    expect(canRead).toHaveBeenCalledTimes(1)
    expect(await prisma.shareLink.findUniqueOrThrow({ where: { id: link.id } })).toMatchObject({
      revokedAt: null,
    })
  })

  it("honors cancellation instead of applying stale evidence on a retry", async () => {
    const policy = await enableSharing()
    const identity = await createIdentity("501")
    const target = await createTarget(42n)
    const link = await createLink(identity, target)
    const controller = new AbortController()
    const cancellation = new Error("Permission check canceled.")
    const canRead = vi
      .fn<GitHubReviewDirectory["canRead"]>()
      .mockImplementationOnce(async (_repository, _login, _githubId, _signal, onDenied) => {
        await prisma.sharingSetting.update({
          where: { id: policy.id },
          data: { revision: { increment: 1 } },
        })
        await onDenied!().catch((error: unknown) => {
          controller.abort(cancellation)
          throw error
        })
        return false
      })
      .mockResolvedValue(true)
    const directory = directoryWith(canRead)

    await expect(directory.canRead(42n, "same-login", 501, controller.signal)).rejects.toBe(
      cancellation,
    )
    expect(canRead).toHaveBeenCalledTimes(1)
    expect(await prisma.shareLink.findUniqueOrThrow({ where: { id: link.id } })).toMatchObject({
      revokedAt: null,
    })
  })

  it("stops waiting for earlier conflict retries when canceled without letting later retries skip them", async () => {
    const policy = await enableSharing()
    const cancellation = new Error("Permission check canceled.")
    const controller = new AbortController()
    let releaseFirst!: () => void
    const firstReleased = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    let firstRetrying!: () => void
    const firstRetryStarted = new Promise<void>((resolve) => {
      firstRetrying = resolve
    })
    const conflicted = new Map<bigint, () => void>()
    function conflictOf(repository: bigint) {
      return new Promise<void>((resolve) => conflicted.set(repository, resolve))
    }
    function callsFor(repository: bigint) {
      return canRead.mock.calls.filter((call) => call[0] === repository).length
    }
    const canRead = vi.fn<GitHubReviewDirectory["canRead"]>(
      async (repository, _login, _githubId, _signal, onDenied) => {
        if (callsFor(repository) > 1) {
          if (repository === 42n) {
            firstRetrying()
            await firstReleased
          }
          return true
        }
        await prisma.sharingSetting.update({
          where: { id: policy.id },
          data: { revision: { increment: 1 } },
        })
        await onDenied!().finally(() => conflicted.get(repository)?.())
        return false
      },
    )
    const directory = directoryWith(canRead)

    const first = directory.canRead(42n, "first", 501)
    await firstRetryStarted
    const canceledConflict = conflictOf(43n)
    const canceled = directory.canRead(43n, "canceled", 502, controller.signal)
    await canceledConflict
    await new Promise((resolve) => setTimeout(resolve, 10))
    controller.abort(cancellation)
    await expect(canceled).rejects.toBe(cancellation)

    const laterConflict = conflictOf(44n)
    const later = directory.canRead(44n, "later", 503)
    await laterConflict
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(callsFor(44n)).toBe(1)

    releaseFirst()
    await expect(first).resolves.toBe(true)
    await expect(later).resolves.toBe(true)
    expect(callsFor(43n)).toBe(1)
    expect(callsFor(44n)).toBe(2)
  })

  it("fails explicitly after bounded contention without revoking from stale evidence", async () => {
    const policy = await enableSharing()
    const identity = await createIdentity("501")
    const target = await createTarget(42n)
    const link = await createLink(identity, target)
    const canRead = vi.fn<GitHubReviewDirectory["canRead"]>(
      async (_repository, _login, _githubId, _signal, onDenied) => {
        if (canRead.mock.calls.length >= 20) {
          throw new Error("Permission check did not stop after repeated contention.")
        }
        await prisma.sharingSetting.update({
          where: { id: policy.id },
          data: { revision: { increment: 1 } },
        })
        await onDenied!()
        return false
      },
    )
    const directory = directoryWith(canRead)

    await expect(directory.canRead(42n, "same-login", 501)).rejects.toMatchObject({
      code: "policy_changed",
    })
    expect(canRead.mock.calls.length).toBeGreaterThan(1)
    expect(canRead.mock.calls.length).toBeLessThan(20)
    expect(await prisma.shareLink.findUniqueOrThrow({ where: { id: link.id } })).toMatchObject({
      revokedAt: null,
    })
  })

  it("propagates unavailable fresh permission evidence without revoking links", async () => {
    const policy = await enableSharing()
    const identity = await createIdentity("501")
    const target = await createTarget(42n)
    const link = await createLink(identity, target)
    const unavailable = new Error("Permission provider unavailable.")
    const canRead = vi
      .fn<GitHubReviewDirectory["canRead"]>()
      .mockImplementationOnce(async (_repository, _login, _githubId, _signal, onDenied) => {
        await prisma.sharingSetting.update({
          where: { id: policy.id },
          data: { revision: { increment: 1 } },
        })
        await onDenied!()
        return false
      })
      .mockRejectedValue(unavailable)
    const directory = directoryWith(canRead)

    await expect(directory.canRead(42n, "same-login", 501)).rejects.toBe(unavailable)
    expect(canRead).toHaveBeenCalledTimes(2)
    expect(await prisma.shareLink.findUniqueOrThrow({ where: { id: link.id } })).toMatchObject({
      revokedAt: null,
    })
  })

  it("propagates revocation write failures without reporting a completed denied read", async () => {
    const policy = await enableSharing()
    const identity = await createIdentity("501")
    const target = await createTarget(42n)
    const link = await createLink(identity, target)
    const failure = new Error("Revocation transaction failed.")
    vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(failure)
    const canRead = vi.fn<GitHubReviewDirectory["canRead"]>(
      async (_repository, _login, _githubId, _signal, onDenied) => {
        await onDenied!()
        return false
      },
    )
    const directory = directoryWith(canRead)

    await expect(directory.canRead(42n, "same-login", 501)).rejects.toBe(failure)
    expect(canRead).toHaveBeenCalledTimes(1)
    expect(await prisma.shareLink.findUniqueOrThrow({ where: { id: link.id } })).toMatchObject({
      revokedAt: null,
    })
    expect(
      await prisma.sharingSetting.findUniqueOrThrow({ where: { id: policy.id } }),
    ).toMatchObject({ revision: policy.revision })
  })
})
