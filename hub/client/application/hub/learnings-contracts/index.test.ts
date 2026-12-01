import { describe, expect, it } from "vitest"

import { learningDecisionInputSchema, learningsResponseSchema } from "."

const digest = `sha256:${"a".repeat(64)}`

const evidence = {
  eventId: "evt_1",
  commentId: 17,
  body: "The email field needs a visible label.",
  authorLogin: "mona",
  authorAvatarUrl: null,
  prototypeId: "17",
  prototypeName: "Checkout",
  createdAt: "2026-11-09T20:00:00.000Z",
}

describe("Learnings contracts", () => {
  it("accepts Hub responses and Solo activity summaries", () => {
    const response = {
      accessDenied: false as const,
      repository: {
        id: "2001",
        nameWithOwner: "github/prototype",
        defaultBranch: "main",
      },
      capabilities: { administerHub: false, administerRepository: true },
      permissions: { viewEvidence: true, decide: true, requestRun: true },
      copilot: { state: "connected" as const, connectedBy: "hub-admin" },
      automaticRunsEnabled: false,
      solo: false,
      localLearningSetupNeeded: false,
      activity: [
        {
          date: "2026-11-10",
          runs: 2,
          commentsAnalyzed: 4,
          commentsTagged: 2,
          suggestions: 1,
          lastRun: {
            state: "failed",
            startedAt: "2026-11-10T12:00:00.000Z",
            startedBy: { type: "user", login: "mona" },
          },
        },
      ],
      today: "2026-11-10",
      usageCredits: "0.0735",
      runAvailable: true,
      firstRunNeeded: false,
      loadError: null,
      identityReviewCount: 1,
      suggestions: [
        {
          id: "mem_suggestion",
          title: "Visible field labels",
          content: "a".repeat(3999) + "🙂",
          reviewDigest: digest,
          support: { reviewers: 2, prototypes: 2 },
          replaces: [
            { id: "mem_old", content: "Use a label when a field is unclear." },
            { id: "mem_withheld", content: null },
          ],
          evidence: [evidence],
          otherEvidenceCount: 1,
          contradictions: [{ ...evidence, eventId: "evt_2", body: null }],
          otherContradictionsCount: 2,
        },
      ],
      learnings: [
        {
          id: "mem_accepted",
          title: "One primary button",
          content: "Use one primary button per form.",
          digest,
          acceptedBy: "octocat",
          acceptedAt: "2026-11-08T20:00:00.000Z",
          edited: true,
          status: "recalled" as const,
        },
        {
          id: "mem_damaged",
          title: null,
          content: null,
          digest: null,
          acceptedBy: null,
          acceptedAt: null,
          edited: false,
          status: "damaged" as const,
        },
      ],
      rejected: [
        {
          id: "mem_rejected",
          title: "Hide optional labels",
          content: "Hide labels on optional fields.",
          digest,
          state: "rejected" as const,
          replaces: [],
          decidedBy: "octocat",
          decidedAt: "2026-11-08T20:00:00.000Z",
          reason: "Labels help everyone.",
        },
      ],
      recall: {
        text: "Approved team learnings\n1. Use one primary button per form.",
        count: 1,
      },
      runs: [
        {
          id: 8,
          startedAt: "2026-11-10T12:00:00.000Z",
          startedBy: { type: "user" as const, login: "octocat" },
          state: "succeeded" as const,
          result: {
            type: "succeeded" as const,
            commentsConsidered: 400,
            commentsLabeled: 120,
            commentsRemaining: 35,
            suggestions: 2,
            suggestionsRemaining: 1,
          },
          usage: { credits: "0.0735", requests: 2 },
        },
        {
          id: 7,
          startedAt: "2026-11-09T12:00:00.000Z",
          startedBy: { type: "daily" as const },
          state: "failed" as const,
          result: { type: "failed" as const, summary: "Copilot did not return a result." },
          usage: null,
        },
      ],
    }

    expect(learningsResponseSchema.parse(response)).toEqual(response)
    expect(
      learningsResponseSchema.safeParse({
        ...response,
        capabilities: { administerHub: true, administerRepository: false },
      }).success,
    ).toBe(false)

    const soloActivity = {
      ...response,
      solo: true,
      permissions: { ...response.permissions, requestRun: false },
      usageCredits: null,
      runAvailable: false,
      runs: [],
      activity: [
        {
          date: "2026-11-10",
          runState: "succeeded",
          startedAt: "2026-11-10T12:00:00.000Z",
          startedBy: { type: "agent" },
          commentsAnalyzed: 4,
          commentsTagged: 2,
          suggestions: 1,
        },
      ],
    }

    expect(learningsResponseSchema.parse(soloActivity)).toEqual(soloActivity)
    expect(learningsResponseSchema.safeParse({ ...soloActivity, solo: false }).success).toBe(false)
  })

  it.each([false, true])(
    "keeps denied responses free of learning data when Hub administration is %s",
    (canAdministerHub) => {
      const repository = {
        id: "2001",
        nameWithOwner: "github/prototype",
        defaultBranch: "main",
      }
      expect(
        learningsResponseSchema.parse({
          accessDenied: true,
          repository,
          capabilities: { administerHub: canAdministerHub, administerRepository: false },
        }),
      ).toEqual({
        accessDenied: true,
        repository,
        capabilities: { administerHub: canAdministerHub, administerRepository: false },
      })
      expect(
        learningsResponseSchema.safeParse({
          accessDenied: true,
          repository,
          capabilities: { administerHub: canAdministerHub, administerRepository: false },
          permissions: { viewEvidence: false, decide: false, requestRun: false },
          suggestions: [{ evidence: [evidence] }],
        }).success,
      ).toBe(false)
    },
  )

  it.each([
    ["accept", { decision: "accept", digest }],
    ["edited acceptance", { decision: "accept", digest, content: "a".repeat(3999) + "🙂" }],
    ["reject", { decision: "reject", digest, reason: "The design system already covers this." }],
    ["retire", { decision: "retire", reason: "This guidance no longer applies." }],
  ])("accepts the exact %s decision input", (_label, input) => {
    expect(learningDecisionInputSchema.parse(input)).toEqual(input)
  })

  it.each([
    ["accept without the reviewed digest", { decision: "accept" }],
    ["reject without the reviewed digest", { decision: "reject", reason: "Already covered." }],
    ["reject without a reason", { decision: "reject", digest }],
    ["retire with a digest", { decision: "retire", digest, reason: "No longer applies." }],
    ["a malformed digest", { decision: "accept", digest: "sha256:not-a-digest" }],
    [
      "guidance longer than Solo allows",
      { decision: "edit", digest, content: "a".repeat(4001), reason: "Clarify the rule." },
    ],
  ])("rejects %s", (_label, input) => {
    expect(learningDecisionInputSchema.safeParse(input).success).toBe(false)
  })

  it.each([".", ".."])("rejects the dot-segment learning identifier %s", (id) => {
    const response = {
      ...learningsResponseSchema.parse({
        accessDenied: true,
        repository: {
          id: "2001",
          nameWithOwner: "github/prototype",
          defaultBranch: "main",
        },
        capabilities: { administerHub: false, administerRepository: false },
      }),
      accessDenied: false as const,
      capabilities: { administerHub: false, administerRepository: true },
      permissions: { viewEvidence: true, decide: true, requestRun: true },
      copilot: { state: "not-connected" as const },
      automaticRunsEnabled: false,
      solo: false,
      localLearningSetupNeeded: false,
      activity: [],
      today: "2026-11-10",
      usageCredits: "0",
      runAvailable: false,
      loadError: null,
      firstRunNeeded: false,
      identityReviewCount: 0,
      suggestions: [
        {
          id,
          title: null,
          content: "Use visible labels.",
          reviewDigest: digest,
          support: null,
          replaces: [],
          evidence: [],
          otherEvidenceCount: 0,
          contradictions: [],
          otherContradictionsCount: 0,
        },
      ],
      learnings: [],
      rejected: [],
      recall: { text: "", count: 0 },
      runs: [],
    }

    expect(learningsResponseSchema.safeParse(response).success).toBe(false)
  })
})
