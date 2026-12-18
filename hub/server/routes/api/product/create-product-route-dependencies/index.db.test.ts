import { generateKeyPairSync } from "node:crypto"
import { describe, expect, it, vi } from "vitest"

import { prisma } from "../../../../integrations/prisma"
import { advanceGitHubRepositoryAccessState } from "../../../../repositories/github-repository-access-states/advance-github-repository-access-state"
import type { ProductRouteDependencies } from "../types"
import { createProductRouteDependencies } from "."

const installationId = "456"
const githubLogin = "synthetic-preview-reader"
const githubUserId = 81002

async function githubMember(repositoryId: string) {
  const user = await prisma.user.create({
    data: { profile: { create: { provider: "github", login: githubLogin } } },
  })
  const identity = await prisma.externalIdentity.create({
    data: {
      userId: user.id,
      provider: "github",
      issuer: "https://github.com",
      subject: String(githubUserId),
    },
  })
  const membership = await prisma.membership.create({ data: { userId: user.id } })
  await prisma.repositoryAccessGrant.create({
    data: { repositoryId, membershipId: membership.id, observedAt: new Date() },
  })
  return {
    membershipId: membership.id,
    externalIdentityId: identity.id,
    sessionProvider: "github",
    role: "MEMBER" as const,
  }
}

function productDependencies(
  githubRepositoryId: number,
  readPermission: () => Promise<Response>,
  getRepositoryPermission?: NonNullable<ProductRouteDependencies["getRepositoryPermission"]>,
) {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
  const requested: string[] = []
  const product = createProductRouteDependencies({
    scopeGitHubMembers: true,
    githubRepositoryCredentials: { appId: "123", installationId, privateKey },
    ...(getRepositoryPermission ? { getRepositoryPermission } : {}),
    requestGitHub: (async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input)
      requested.push(`${init?.method} ${url.pathname}`)
      if (url.origin === "https://api.github.com") {
        if (
          init?.method === "POST" &&
          url.pathname === `/app/installations/${installationId}/access_tokens`
        ) {
          if (typeof init.body !== "string") throw new Error("Missing GitHub repository IDs.")
          const payload: unknown = JSON.parse(init.body)
          expect(payload).toEqual({ repository_ids: [githubRepositoryId] })
          return Response.json({ token: "synthetic-installation-token" })
        }
        if (init?.method === "GET" && url.pathname === `/repositories/${githubRepositoryId}`) {
          return Response.json({ id: githubRepositoryId, full_name: "team/checkout" })
        }
        if (
          init?.method === "GET" &&
          url.pathname === `/repos/team/checkout/collaborators/${githubLogin}/permission`
        ) {
          return readPermission()
        }
      }
      throw new Error(`Unexpected synthetic GitHub request: ${init?.method} ${url.pathname}`)
    }) satisfies typeof fetch,
  })
  return { product, requested }
}

async function enableGitHubProvider() {
  const provider = await prisma.authenticationProvider.create({
    data: { key: "github", enabled: false },
  })
  const revision = await prisma.authenticationProviderRevision.create({
    data: { providerId: provider.id, revision: 1, configurationDigest: "a".repeat(64) },
  })
  await prisma.authenticationProvider.update({
    where: { id: provider.id },
    data: { enabled: true, selectedRevisionId: revision.id },
  })
}

async function entraAdministrator(repositoryId: string) {
  const user = await prisma.user.create({
    data: { profile: { create: { provider: "entra", login: "entra-branch-admin" } } },
  })
  const identity = await prisma.externalIdentity.create({
    data: {
      userId: user.id,
      provider: "entra",
      issuer: "https://login.microsoftonline.com/6d043a3d-8676-4168-a473-bf35cb21cb6e/v2.0",
      subject: "synthetic-entra-branch-admin",
    },
  })
  const membership = await prisma.membership.create({ data: { userId: user.id } })
  await prisma.repositoryAccessGrant.create({
    data: {
      repositoryId,
      membershipId: membership.id,
      accessLevel: "ADMIN",
      observedAt: new Date(),
    },
  })
  return {
    membershipId: membership.id,
    externalIdentityId: identity.id,
    sessionProvider: "entra",
    role: "ADMINISTRATOR" as const,
  }
}

function readPermission() {
  return Response.json({ permission: "read", user: { id: githubUserId } })
}

describe("createProductRouteDependencies()", () => {
  describe("getVerifiedRepositoryPermission()", () => {
    it("checks GitHub with the supplied repository ID", async () => {
      const repository = await prisma.repository.create({
        data: { githubRepositoryId: 27201, nameWithOwner: "team/checkout", defaultBranch: "main" },
      })
      const viewer = await githubMember(repository.id)
      const { product, requested } = productDependencies(27299, () =>
        Promise.resolve(readPermission()),
      )

      await expect(
        product.getVerifiedRepositoryPermission!(viewer, repository.id, 27299n),
      ).resolves.toBe("read")
      expect(requested).toContain("GET /repositories/27299")
    })

    it.each([
      "the repository is removed",
      "the viewer loses repository access",
      "the GitHub access revision changes",
    ] as const)("returns no permission when %s during the GitHub check", async (change) => {
      const githubRepositoryId = 27202
      const repository = await prisma.repository.create({
        data: { githubRepositoryId, nameWithOwner: "team/checkout", defaultBranch: "main" },
      })
      const viewer = await githubMember(repository.id)
      const { product, requested } = productDependencies(githubRepositoryId, async () => {
        if (change === "the repository is removed") {
          await prisma.repository.update({
            where: { id: repository.id },
            data: { removedAt: new Date() },
          })
        } else if (change === "the viewer loses repository access") {
          await prisma.repositoryAccessGrant.deleteMany({
            where: { repositoryId: repository.id, membershipId: viewer.membershipId },
          })
        } else {
          await advanceGitHubRepositoryAccessState(prisma)
        }
        return readPermission()
      })

      await expect(
        product.getVerifiedRepositoryPermission!(viewer, repository.id, BigInt(githubRepositoryId)),
      ).resolves.toBeNull()
      expect(requested).toContain(
        `GET /repos/team/checkout/collaborators/${githubLogin}/permission`,
      )
    })
  })

  describe("branchExclusions.authorizeAdministration()", () => {
    it("does not grant branch-exclusion access to an Entra session with a cached admin grant", async () => {
      const githubRepositoryId = 27203
      const repository = await prisma.repository.create({
        data: { githubRepositoryId, nameWithOwner: "team/checkout", defaultBranch: "main" },
      })
      await enableGitHubProvider()
      const viewer = await entraAdministrator(repository.id)
      const getRepositoryPermission: NonNullable<
        ProductRouteDependencies["getRepositoryPermission"]
      > = vi.fn().mockResolvedValue("admin")
      const { product } = productDependencies(
        githubRepositoryId,
        () => Promise.resolve(readPermission()),
        getRepositoryPermission,
      )

      await expect(
        product.branchExclusions!.authorizeAdministration(viewer, repository.id),
      ).resolves.toBe(false)
      expect(getRepositoryPermission).not.toHaveBeenCalled()
    })

    it("allows current GitHub admin permission when the cached repository grant is stale", async () => {
      const githubRepositoryId = 27204
      const repository = await prisma.repository.create({
        data: { githubRepositoryId, nameWithOwner: "team/checkout", defaultBranch: "main" },
      })
      await enableGitHubProvider()
      const viewer = await githubMember(repository.id)
      const getRepositoryPermission: NonNullable<
        ProductRouteDependencies["getRepositoryPermission"]
      > = vi.fn().mockResolvedValue("admin")
      const { product } = productDependencies(
        githubRepositoryId,
        () => Promise.resolve(readPermission()),
        getRepositoryPermission,
      )

      await expect(
        product.branchExclusions!.authorizeAdministration(viewer, repository.id),
      ).resolves.toBe(true)
      expect(getRepositoryPermission).toHaveBeenCalledExactlyOnceWith(viewer, repository.id)
    })

    it("denies a current GitHub non-admin despite a cached admin grant", async () => {
      const githubRepositoryId = 27205
      const repository = await prisma.repository.create({
        data: { githubRepositoryId, nameWithOwner: "team/checkout", defaultBranch: "main" },
      })
      await enableGitHubProvider()
      const viewer = await githubMember(repository.id)
      await prisma.repositoryAccessGrant.updateMany({
        where: { membershipId: viewer.membershipId, repositoryId: repository.id },
        data: { accessLevel: "ADMIN" },
      })
      const getRepositoryPermission: NonNullable<
        ProductRouteDependencies["getRepositoryPermission"]
      > = vi.fn().mockResolvedValue("write")
      const { product } = productDependencies(
        githubRepositoryId,
        () => Promise.resolve(readPermission()),
        getRepositoryPermission,
      )

      await expect(
        product.branchExclusions!.authorizeAdministration(viewer, repository.id),
      ).resolves.toBe(false)
      expect(getRepositoryPermission).toHaveBeenCalledExactlyOnceWith(viewer, repository.id)
    })
  })
})
