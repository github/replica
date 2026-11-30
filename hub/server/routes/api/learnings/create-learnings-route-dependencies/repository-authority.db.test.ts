import { once } from "node:events"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import pino from "pino"
import { describe, expect, it, vi } from "vitest"

import { createApp } from "../../../../create-app"
import { hashAuthenticationValue } from "../../../../domains/authentication/hash-authentication-value"
import { executeLearningDecision } from "../../../../domains/learning/execute-learning-decision"
import { findSoloLearningStore } from "../../../../domains/learning/find-solo-learning-store"
import { getLearningOverview } from "../../../../domains/learning/get-learning-overview"
import { prisma } from "../../../../integrations/prisma"
import { getDatabaseUrl } from "../../../../../test/database/get-database-url"
import { createLearningsRouteDependencies } from "."

vi.mock("../../../../domains/learning/execute-learning-decision", () => ({
  executeLearningDecision: vi.fn(),
}))
vi.mock("../../../../domains/learning/get-learning-overview", () => ({
  getLearningOverview: vi.fn(),
}))
vi.mock("../../../../domains/learning/find-solo-learning-store", () => ({
  findSoloLearningStore: vi.fn(),
}))

describe("learning overview repository visibility", () => {
  it("lets a Hub administrator read an identified repository without decision authority", async () => {
    const user = await prisma.user.create({ data: {} })
    const membership = await prisma.membership.create({ data: { userId: user.id } })
    const repository = await prisma.repository.create({
      data: {
        defaultBranch: "main",
        githubRepositoryId: 17n,
        nameWithOwner: "octo/private",
      },
    })
    const repositoryMember = await prisma.user.create({ data: {} })
    const repositoryMembership = await prisma.membership.create({
      data: { userId: repositoryMember.id },
    })
    await prisma.repositoryAccessGrant.create({
      data: {
        accessLevel: "READ",
        membershipId: repositoryMembership.id,
        observedAt: new Date(),
        repositoryId: repository.id,
      },
    })
    const restore = vi.fn().mockResolvedValue({
      membershipId: membership.id,
      userId: user.id,
      provider: "github",
      sessionProvider: "github",
      login: "mona",
      name: "Mona",
      role: "ADMINISTRATOR",
    })
    const origin = "https://hub.example.test"
    const learnings = await createLearningsRouteDependencies(
      { HUB_APPLICATION_ORIGIN: origin, DATABASE_URL: getDatabaseUrl() },
      { restore },
      pino({ level: "silent" }),
      { scopeGitHubMembers: true },
    )
    const overview = vi.spyOn(learnings, "getOverview").mockResolvedValue({
      loadError: null,
      solo: false,
      localLearningSetupNeeded: false,
      identityReviewCount: 0,
      suggestions: [],
      learnings: [],
      rejected: [],
      recall: { text: "private learning data", count: 1 },
    })
    vi.spyOn(learnings, "getCopilot").mockResolvedValue({ state: "not-connected" })
    const server = createServer(
      createApp({
        authentication: {
          currentSession: { restore },
          signOut: { applicationOrigin: origin, secureCookie: false, end: vi.fn() },
        },
        learnings,
      }),
    )
    server.listen(0, "127.0.0.1")
    await once(server, "listening")
    try {
      const { port } = server.address() as AddressInfo
      const response = await fetch(
        `http://127.0.0.1:${port}/api/repositories/${repository.id}/learnings`,
        { headers: { cookie: "hub_session=hub-admin-session" } },
      )
      const body = await response.text()

      expect(response.status).toBe(200)
      expect(JSON.parse(body)).toMatchObject({
        accessDenied: false,
        repository: { id: repository.id },
        capabilities: { administerHub: true, administerRepository: false },
        permissions: { viewEvidence: true, decide: false, requestRun: false },
        usageCredits: null,
        runs: [],
        recall: { text: "private learning data", count: 1 },
      })
      expect(overview).toHaveBeenCalledOnce()
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      )
    }
  })

  it("returns no data when an ID-backed repository is removed while its overview loads", async () => {
    const provider = await prisma.authenticationProvider.create({
      data: { key: "github", enabled: false },
    })
    const revision = await prisma.authenticationProviderRevision.create({
      data: {
        configurationDigest: "a".repeat(64),
        providerId: provider.id,
        revision: 1,
      },
    })
    await prisma.authenticationProvider.update({
      data: { enabled: true, selectedRevisionId: revision.id },
      where: { id: provider.id },
    })
    const user = await prisma.user.create({ data: {} })
    const membership = await prisma.membership.create({ data: { userId: user.id } })
    const identity = await prisma.externalIdentity.create({
      data: {
        issuer: "https://github.com",
        provider: "github",
        subject: "17",
        userId: user.id,
      },
    })
    const revocation = await prisma.sessionRevocationState.findUniqueOrThrow({
      where: { key: "global" },
    })
    await prisma.hubSession.create({
      data: {
        digest: hashAuthenticationValue("test"),
        expiresAt: new Date(Date.now() + 60_000),
        externalIdentityId: identity.id,
        membershipId: membership.id,
        providerRevisionId: revision.id,
        revocationRevision: revocation.revision,
      },
    })
    const repository = await prisma.repository.create({
      data: {
        defaultBranch: "main",
        githubRepositoryId: 17n,
        nameWithOwner: "octo/example",
      },
    })
    await prisma.repositoryAccessGrant.create({
      data: {
        accessLevel: "ADMIN",
        membershipId: membership.id,
        observedAt: new Date(),
        repositoryId: repository.id,
      },
    })
    const restore = vi.fn().mockResolvedValue({
      membershipId: membership.id,
      userId: user.id,
      provider: "github",
      sessionProvider: "github",
      login: "mona",
      name: "Mona",
      role: "MEMBER",
    })
    const origin = "https://hub.example.test"
    vi.mocked(getLearningOverview).mockImplementationOnce(async () => {
      await prisma.repository.update({
        data: { removedAt: new Date() },
        where: { id: repository.id },
      })
      return {
        loadError: null,
        identityReviewCount: 1,
        suggestions: [],
        learnings: [],
        rejected: [],
        recall: { text: "private recall", count: 1 },
      }
    })
    const learnings = await createLearningsRouteDependencies(
      { HUB_APPLICATION_ORIGIN: origin, DATABASE_URL: getDatabaseUrl() },
      { restore },
      pino({ level: "silent" }),
    )
    const server = createServer(
      createApp({
        authentication: {
          currentSession: { restore },
          signOut: { applicationOrigin: origin, secureCookie: false, end: vi.fn() },
        },
        learnings,
      }),
    )
    server.listen(0, "127.0.0.1")
    await once(server, "listening")
    try {
      const { port } = server.address() as AddressInfo
      const response = await fetch(
        `http://127.0.0.1:${port}/api/repositories/${repository.id}/learnings`,
        { headers: { cookie: "hub_session=test" } },
      )
      const body = await response.text()

      expect(vi.mocked(getLearningOverview)).toHaveBeenCalledOnce()
      expect(response.status).toBe(404)
      expect(JSON.parse(body)).toEqual({
        code: "repository_not_found",
        error: "Repository not found.",
      })
      expect(body).not.toContain("private recall")
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      )
    }
  })
})

describe("learning decision repository authority", () => {
  it("rejects a decision when the Solo repository scope changes before commit", async () => {
    const provider = await prisma.authenticationProvider.create({
      data: { key: "local", enabled: false },
    })
    const revision = await prisma.authenticationProviderRevision.create({
      data: {
        configurationDigest: "c".repeat(64),
        providerId: provider.id,
        revision: 1,
      },
    })
    await prisma.authenticationProvider.update({
      data: { enabled: true, selectedRevisionId: revision.id },
      where: { id: provider.id },
    })
    const user = await prisma.user.create({ data: {} })
    const membership = await prisma.membership.create({ data: { userId: user.id } })
    const identity = await prisma.externalIdentity.create({
      data: {
        issuer: "local",
        provider: "local",
        subject: "local-developer",
        userId: user.id,
      },
    })
    const revocation = await prisma.sessionRevocationState.findUniqueOrThrow({
      where: { key: "global" },
    })
    const sessionDigest = hashAuthenticationValue("local-session")
    await prisma.hubSession.create({
      data: {
        digest: sessionDigest,
        expiresAt: new Date(Date.now() + 60_000),
        externalIdentityId: identity.id,
        membershipId: membership.id,
        providerRevisionId: revision.id,
        revocationRevision: revocation.revision,
      },
    })
    const localPath = "/tmp/replica-solo"
    const repository = await prisma.repository.create({
      data: {
        defaultBranch: "main",
        githubRepositoryId: null,
        localPath,
        nameWithOwner: "local/solo",
      },
    })
    await prisma.repositoryAccessGrant.create({
      data: {
        accessLevel: "ADMIN",
        membershipId: membership.id,
        observedAt: new Date(),
        repositoryId: repository.id,
      },
    })
    const directory = `${localPath}/.replica/learning`
    vi.mocked(findSoloLearningStore)
      .mockResolvedValueOnce({
        directory,
        repositoryScope: "local/repositories/00000000-0000-4000-8000-000000000001",
      })
      .mockResolvedValueOnce({
        directory,
        repositoryScope: "local/repositories/00000000-0000-4000-8000-000000000002",
      })
    const learnings = await createLearningsRouteDependencies(
      { HUB_APPLICATION_ORIGIN: "https://hub.example.test", DATABASE_URL: getDatabaseUrl() },
      { restore: vi.fn() },
      pino({ level: "silent" }),
    )

    await expect(
      learnings.decide({
        actor: "human:mona",
        actorMembershipId: membership.id,
        decision: { decision: "accept", digest: `sha256:${"a".repeat(64)}` },
        learningId: "mem_1",
        repositoryId: repository.id,
        sessionDigest,
      }),
    ).rejects.toMatchObject({ code: "repository_scope_unavailable" })

    expect(vi.mocked(findSoloLearningStore)).toHaveBeenCalledTimes(2)
    expect(vi.mocked(executeLearningDecision)).not.toHaveBeenCalled()
    expect(
      await prisma.learningDecisionOperation.count({
        where: { repositoryId: repository.id },
      }),
    ).toBe(0)
  })

  it("audits a lost authority denial without reaching the learning store or recording its reason", async () => {
    const provider = await prisma.authenticationProvider.create({
      data: { key: "github", enabled: false },
    })
    const revision = await prisma.authenticationProviderRevision.create({
      data: {
        configurationDigest: "a".repeat(64),
        providerId: provider.id,
        revision: 1,
      },
    })
    await prisma.authenticationProvider.update({
      data: { enabled: true, selectedRevisionId: revision.id },
      where: { id: provider.id },
    })
    const user = await prisma.user.create({ data: {} })
    const membership = await prisma.membership.create({ data: { userId: user.id } })
    const identity = await prisma.externalIdentity.create({
      data: {
        issuer: "https://github.com",
        provider: "github",
        subject: "17",
        userId: user.id,
      },
    })
    const revocation = await prisma.sessionRevocationState.findUniqueOrThrow({
      where: { key: "global" },
    })
    const sessionDigest = "b".repeat(64)
    await prisma.hubSession.create({
      data: {
        digest: sessionDigest,
        expiresAt: new Date(Date.now() + 60_000),
        externalIdentityId: identity.id,
        membershipId: membership.id,
        providerRevisionId: revision.id,
        revocationRevision: revocation.revision,
      },
    })
    const repository = await prisma.repository.create({
      data: {
        defaultBranch: "main",
        githubRepositoryId: 17n,
        nameWithOwner: "octo/example",
      },
    })
    const grant = await prisma.repositoryAccessGrant.create({
      data: {
        accessLevel: "ADMIN",
        membershipId: membership.id,
        observedAt: new Date(),
        repositoryId: repository.id,
      },
    })
    const learnings = await createLearningsRouteDependencies(
      {
        HUB_APPLICATION_ORIGIN: "https://hub.example.test",
        DATABASE_URL: getDatabaseUrl(),
      },
      { restore: vi.fn() },
      pino({ level: "silent" }),
    )
    await prisma.repositoryAccessGrant.update({
      data: { accessLevel: "READ" },
      where: { id: grant.id },
    })
    const privateReason = "A confidential explanation from the reviewer."

    await expect(
      learnings.decide({
        actor: "human:mona",
        actorMembershipId: membership.id,
        decision: { decision: "retire", reason: privateReason },
        learningId: "mem_private",
        repositoryId: repository.id,
        sessionDigest,
      }),
    ).rejects.toMatchObject({
      code: "repository_administrator_required",
      status: 403,
    })

    expect(vi.mocked(executeLearningDecision)).not.toHaveBeenCalled()
    expect(
      await prisma.learningDecisionOperation.count({
        where: { repositoryId: repository.id },
      }),
    ).toBe(0)
    const audits = await prisma.securityAudit.findMany({
      where: {
        action: "repository.administration.learning_decision.denied",
        targetId: repository.id,
      },
    })
    expect(audits).toHaveLength(1)
    expect(audits[0]).toMatchObject({
      outcome: "DENIED",
      targetType: "repository",
      context: {
        actorMembershipId: membership.id,
        operation: "learning_decision",
        reason: "authority_missing",
      },
    })
    expect(JSON.stringify(audits[0])).not.toContain("mem_private")
    expect(JSON.stringify(audits[0])).not.toContain(privateReason)
  })
})

describe("learning settings repository authority", () => {
  it("does not change review-comment consent after a Hub admin loses repository admin access", async () => {
    const provider = await prisma.authenticationProvider.create({
      data: { key: "github", enabled: false },
    })
    const revision = await prisma.authenticationProviderRevision.create({
      data: {
        configurationDigest: "d".repeat(64),
        providerId: provider.id,
        revision: 1,
      },
    })
    await prisma.authenticationProvider.update({
      data: { enabled: true, selectedRevisionId: revision.id },
      where: { id: provider.id },
    })
    const user = await prisma.user.create({ data: {} })
    const membership = await prisma.membership.create({ data: { userId: user.id } })
    const identity = await prisma.externalIdentity.create({
      data: {
        issuer: "https://github.com",
        provider: "github",
        subject: "19",
        userId: user.id,
      },
    })
    await prisma.membershipAssignment.create({
      data: {
        externalIdentityId: identity.id,
        membershipId: membership.id,
        role: "ADMINISTRATOR",
        source: "HUB_ADMINISTRATOR",
      },
    })
    const revocation = await prisma.sessionRevocationState.findUniqueOrThrow({
      where: { key: "global" },
    })
    const sessionDigest = "c".repeat(64)
    await prisma.hubSession.create({
      data: {
        digest: sessionDigest,
        expiresAt: new Date(Date.now() + 60_000),
        externalIdentityId: identity.id,
        membershipId: membership.id,
        providerRevisionId: revision.id,
        revocationRevision: revocation.revision,
      },
    })
    const repository = await prisma.repository.create({
      data: {
        defaultBranch: "main",
        githubRepositoryId: 19n,
        nameWithOwner: "octo/consent",
      },
    })
    const accessGrant = await prisma.repositoryAccessGrant.create({
      data: {
        accessLevel: "ADMIN",
        membershipId: membership.id,
        observedAt: new Date(),
        repositoryId: repository.id,
      },
    })
    await prisma.repositoryLearningSetting.create({
      data: { repositoryId: repository.id, reviewCommentsTurnedOff: false },
    })
    const learnings = await createLearningsRouteDependencies(
      {
        HUB_APPLICATION_ORIGIN: "https://hub.example.test",
        DATABASE_URL: getDatabaseUrl(),
      },
      { restore: vi.fn() },
      pino({ level: "silent" }),
    )
    await prisma.repositoryAccessGrant.update({
      data: { accessLevel: "READ" },
      where: { id: accessGrant.id },
    })

    await expect(
      learnings.changeLearningSettings({
        actor: "human:mona",
        actorMembershipId: membership.id,
        repositoryId: repository.id,
        reviewComments: false,
        sessionDigest,
      }),
    ).rejects.toMatchObject({
      code: "repository_administrator_required",
      status: 403,
    })

    await expect(
      prisma.repositoryLearningSetting.findUniqueOrThrow({
        where: { repositoryId: repository.id },
        select: {
          reviewCommentsTurnedOff: true,
          reviewCommentsChangedAt: true,
          reviewCommentsChangedByMembershipId: true,
        },
      }),
    ).resolves.toEqual({
      reviewCommentsTurnedOff: false,
      reviewCommentsChangedAt: null,
      reviewCommentsChangedByMembershipId: null,
    })
  })
})
