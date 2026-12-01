import pino from "pino"
import { describe, expect, it, vi } from "vitest"

import { getLearningOverview } from "../../../../domains/learning/get-learning-overview"
import { readShareableLearnings } from "../../../../domains/learning/read-shareable-learnings"
import { prisma } from "../../../../integrations/prisma"
import { getDatabaseUrl } from "../../../../../test/database/get-database-url"
import { createLearningsRouteDependencies } from "."

vi.mock("../../../../domains/learning/get-learning-overview", () => ({
  getLearningOverview: vi.fn(),
}))
vi.mock("../../../../domains/learning/read-shareable-learnings", () => ({
  readShareableLearnings: vi.fn(),
}))

describe("learning shares", () => {
  it("gives other repositories a shared learning until it is withdrawn", async () => {
    const provider = await prisma.authenticationProvider.create({
      data: { key: "github", enabled: false },
    })
    const revision = await prisma.authenticationProviderRevision.create({
      data: { configurationDigest: "a".repeat(64), providerId: provider.id, revision: 1 },
    })
    await prisma.authenticationProvider.update({
      data: { enabled: true, selectedRevisionId: revision.id },
      where: { id: provider.id },
    })
    const user = await prisma.user.create({ data: {} })
    const membership = await prisma.membership.create({ data: { userId: user.id } })
    const identity = await prisma.externalIdentity.create({
      data: { issuer: "https://github.com", provider: "github", subject: "17", userId: user.id },
    })
    await prisma.membershipAssignment.create({
      data: {
        externalIdentityId: identity.id,
        membershipId: membership.id,
        role: "ADMINISTRATOR",
        source: "BOOTSTRAP",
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
    const source = await prisma.repository.create({
      data: { defaultBranch: "main", githubRepositoryId: 17n, nameWithOwner: "octo/source" },
    })
    const receiver = await prisma.repository.create({
      data: { defaultBranch: "main", githubRepositoryId: 18n, nameWithOwner: "octo/receiver" },
    })
    await prisma.repositoryAccessGrant.create({
      data: {
        accessLevel: "ADMIN",
        membershipId: membership.id,
        observedAt: new Date(),
        repositoryId: source.id,
      },
    })
    const digest = `sha256:${"a".repeat(64)}`
    const record = {
      id: "mem_shared",
      digest,
      title: null,
      content: "Use one primary button per page.",
    }
    vi.mocked(readShareableLearnings).mockResolvedValue([record])
    vi.mocked(getLearningOverview).mockResolvedValue({
      loadError: null,
      identityReviewCount: 0,
      suggestions: [],
      learnings: [],
      rejected: [],
      administratorFollowUp: null,
      recall: { text: "", count: 0 },
    })
    const learnings = await createLearningsRouteDependencies(
      { HUB_APPLICATION_ORIGIN: "https://hub.example.test", DATABASE_URL: getDatabaseUrl() },
      { restore: vi.fn() },
      pino({ level: "silent" }),
    )
    const share = {
      actorMembershipId: membership.id,
      learningId: "mem_shared",
      repositoryId: source.id,
      sessionDigest,
    }

    expect(await learnings.share({ ...share, shared: true, digest })).toEqual({
      notice: "Shared across Hub.",
    })
    function received() {
      return learnings.getOverview({ repositoryId: receiver.id, viewer: "human:mona" })
    }
    expect((await received()).shared).toEqual([
      expect.objectContaining({ id: record.id, content: record.content, source: "octo/source" }),
    ])
    vi.mocked(readShareableLearnings).mockResolvedValueOnce([
      { ...record, digest: `sha256:${"b".repeat(64)}`, content: "Not shared." },
    ])
    expect((await received()).shared).toEqual([])
    vi.mocked(getLearningOverview).mockResolvedValueOnce({
      loadError: null,
      administratorFollowUp: null,
      identityReviewCount: 0,
      suggestions: [],
      learnings: [],
      rejected: [
        {
          id: record.id,
          state: "retired",
          digest: null,
          content: null,
          title: null,
          replaces: [],
          reason: null,
          decidedAt: null,
          decidedBy: null,
        },
      ],
      recall: { text: "", count: 0 },
    })
    const retired = await learnings.getOverview({ repositoryId: source.id, viewer: "human:mona" })
    expect(retired.rejected).toMatchObject([
      { id: record.id, state: "retired", shared: true, content: null },
    ])
    await prisma.repository.update({
      where: { id: receiver.id },
      data: { localPath: "/local/checkout" },
    })
    expect((await received()).shared).toEqual([])
    await expect(
      learnings.share({ ...share, repositoryId: receiver.id, shared: true, digest }),
    ).rejects.toMatchObject({ status: 409, code: "learning_not_shareable" })
    await prisma.repository.update({ where: { id: receiver.id }, data: { localPath: null } })
    vi.mocked(readShareableLearnings).mockImplementationOnce(async () => {
      await learnings.share({ ...share, shared: false })
      return [record]
    })
    expect((await received()).shared).toEqual([])
    expect(
      await prisma.learningShare.findUniqueOrThrow({
        where: { repositoryId_learningId: { repositoryId: source.id, learningId: "mem_shared" } },
      }),
    ).toMatchObject({ sharedByMembershipId: membership.id, withdrawnByMembershipId: membership.id })
    const audits = await prisma.securityAudit.findMany({
      where: { targetType: "learning", targetId: "mem_shared" },
      orderBy: { createdAt: "asc" },
    })
    expect(audits.map((audit) => audit.action)).toEqual(["learning.share", "learning.unshare"])
  })

  it("saves no share for a learning agents do not get or an administrator who lost access", async () => {
    const provider = await prisma.authenticationProvider.create({
      data: { key: "github", enabled: false },
    })
    const revision = await prisma.authenticationProviderRevision.create({
      data: { configurationDigest: "a".repeat(64), providerId: provider.id, revision: 1 },
    })
    await prisma.authenticationProvider.update({
      data: { enabled: true, selectedRevisionId: revision.id },
      where: { id: provider.id },
    })
    const user = await prisma.user.create({ data: {} })
    const membership = await prisma.membership.create({ data: { userId: user.id } })
    const identity = await prisma.externalIdentity.create({
      data: { issuer: "https://github.com", provider: "github", subject: "17", userId: user.id },
    })
    await prisma.membershipAssignment.create({
      data: {
        externalIdentityId: identity.id,
        membershipId: membership.id,
        role: "ADMINISTRATOR",
        source: "BOOTSTRAP",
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
    const source = await prisma.repository.create({
      data: { defaultBranch: "main", githubRepositoryId: 17n, nameWithOwner: "octo/source" },
    })
    const grant = await prisma.repositoryAccessGrant.create({
      data: {
        accessLevel: "ADMIN",
        membershipId: membership.id,
        observedAt: new Date(),
        repositoryId: source.id,
      },
    })
    const learnings = await createLearningsRouteDependencies(
      { HUB_APPLICATION_ORIGIN: "https://hub.example.test", DATABASE_URL: getDatabaseUrl() },
      { restore: vi.fn() },
      pino({ level: "silent" }),
    )
    const share = {
      actorMembershipId: membership.id,
      learningId: "mem_shared",
      repositoryId: source.id,
      sessionDigest,
      shared: true as const,
      digest: `sha256:${"a".repeat(64)}`,
    }

    vi.mocked(readShareableLearnings).mockResolvedValueOnce([])
    await expect(learnings.share(share)).rejects.toMatchObject({
      code: "stale_review",
      status: 409,
    })
    vi.mocked(readShareableLearnings).mockResolvedValueOnce([
      { id: "mem_shared", digest: share.digest, title: null, content: "Reviewed wording." },
    ])
    await prisma.repositoryAccessGrant.update({
      data: { accessLevel: "READ" },
      where: { id: grant.id },
    })
    await expect(learnings.share(share)).rejects.toMatchObject({
      code: "repository_administrator_required",
      status: 403,
    })

    expect(await prisma.learningShare.count()).toBe(0)
    const audits = await prisma.securityAudit.findMany({ where: { targetId: source.id } })
    expect(audits.map((audit) => audit.action)).toEqual([
      "repository.administration.learning_share.denied",
    ])
  })
})
