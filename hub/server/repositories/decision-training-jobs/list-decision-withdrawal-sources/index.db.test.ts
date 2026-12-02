import { describe, expect, it } from "vitest"

import { prisma } from "../../../integrations/prisma"
import { listDecisionWithdrawalSources } from "."

describe("listDecisionWithdrawalSources()", () => {
  it("selects only GitHub.com identity evidence for requesters and administrators", async () => {
    const repository = await prisma.repository.create({
      data: { nameWithOwner: "team/withdrawal-identities", defaultBranch: "main" },
    })
    const digest = `sha256:${"a".repeat(64)}`
    const cases = [
      {
        name: "verified",
        profileProvider: "github",
        identities: [
          { provider: "github", issuer: "https://github.com", subject: "verified" },
          { provider: "github", issuer: "https://other.example", subject: "other" },
        ],
        verified: true,
      },
      {
        name: "wrong-issuer",
        profileProvider: "github",
        identities: [{ provider: "github", issuer: "https://other.example", subject: "wrong" }],
        verified: false,
      },
      {
        name: "wrong-provider",
        profileProvider: "github",
        identities: [{ provider: "entra", issuer: "https://github.com", subject: "wrong" }],
        verified: false,
      },
      {
        name: "entra-only",
        profileProvider: "entra",
        identities: [{ provider: "entra", issuer: "https://entra.example", subject: "entra" }],
        verified: false,
      },
      {
        name: "no-identity",
        profileProvider: "github",
        identities: [],
        verified: false,
      },
    ]
    const members = []
    for (const fixture of cases) {
      const user = await prisma.user.create({
        data: {
          membership: { create: {} },
          profile: { create: { provider: fixture.profileProvider, login: fixture.name } },
          externalIdentities: { create: fixture.identities },
        },
        include: { membership: true, externalIdentities: true },
      })
      const membershipId = user.membership!.id
      await prisma.repositoryAccessGrant.create({
        data: {
          repositoryId: repository.id,
          membershipId,
          accessLevel: "ADMIN",
          observedAt: new Date(),
        },
      })
      await prisma.decisionTrainingJob.create({
        data: {
          repositoryId: repository.id,
          requestedByMembershipId: membershipId,
          idempotencyKey: fixture.name,
          configurationGeneration: 1,
          backend: "fixture",
          maxUpdates: 8,
          maxSeconds: 300,
          budgetCredits: "10",
          consentGrantId: "grant-1",
          trainingExportId: "export-1",
          evidenceDigest: digest,
          exportDigest: digest,
          repeatableReviewSnapshotDigest: digest,
          questionDigest: digest,
          buildSetDigest: digest,
          tasksetDigest: digest,
          state: "SUCCEEDED",
        },
      })
      members.push({
        membershipId,
        profile: { provider: fixture.profileProvider, login: fixture.name },
        externalIdentities: fixture.verified
          ? [
              {
                id: user.externalIdentities.find((identity) => identity.subject === "verified")!.id,
              },
            ]
          : [],
      })
    }

    const [result] = await listDecisionWithdrawalSources(prisma)
    expect(result?.id).toBe(repository.id)
    expect(result?.decisionTrainingJobs).toHaveLength(cases.length)
    expect(result?.accessGrants).toHaveLength(cases.length)
    for (const member of members) {
      const expected = {
        profile: member.profile,
        externalIdentities: member.externalIdentities,
      }
      expect(
        result?.decisionTrainingJobs.find(
          (job) => job.requestedByMembershipId === member.membershipId,
        )?.requestedByMembership?.user,
      ).toEqual(expected)
      expect(
        result?.accessGrants.find((grant) => grant.membershipId === member.membershipId)?.membership
          .user,
      ).toEqual(expected)
    }
  })
})
