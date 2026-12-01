import { access } from "node:fs/promises"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { runLearningCommand } from "../../../integrations/learning/run-learning-command"
import { validatePrivateStorageRoot } from "../../../utils/validate-private-storage-root"
import { getLearningHistory } from "."

vi.mock("node:fs/promises", () => ({ access: vi.fn() }))
vi.mock("../../../integrations/learning/run-learning-command", () => ({
  runLearningCommand: vi.fn(),
}))
vi.mock("../../../utils/validate-private-storage-root", () => ({
  validatePrivateStorageRoot: vi.fn(),
}))

describe("getLearningHistory()", () => {
  beforeEach(() => {
    vi.mocked(validatePrivateStorageRoot).mockResolvedValue("/private/learning/repositories/repo")
    vi.mocked(access).mockResolvedValue(undefined)
  })

  it("lists each decision people made, including edits and reinstatements", async () => {
    const edit = {
      at: "2026-11-03T00:00:00.000Z",
      by: { id: "github:mona" },
      decision: "edit",
      reviewedDigest: `sha256:${"a".repeat(64)}`,
      note: "Clearer wording.",
    }
    vi.mocked(runLearningCommand).mockResolvedValue({
      withheld: false,
      record: { evidence: [] },
      versions: [
        {
          version: 1,
          state: "proposed",
          proposal: { proposedAt: "2026-11-01T00:00:00.000Z", proposedBy: { id: "agent:x" } },
        },
        {
          version: 2,
          state: "accepted",
          accepted: { at: "2026-11-02T00:00:00.000Z", by: { id: "github:mona" } },
        },
        {
          version: 3,
          state: "accepted",
          accepted: edit,
        },
        {
          version: 4,
          state: "accepted",
          accepted: edit,
          supersedes: ["mem_other"],
        },
        {
          version: 5,
          state: "accepted",
          accepted: { ...edit, reviewedDigest: `sha256:${"b".repeat(64)}` },
        },
        {
          version: 6,
          state: "retired",
          retired: { at: "2026-11-04T00:00:00.000Z", reason: "No longer true." },
        },
        { version: 7, state: "accepted", withheld: true },
        { withheld: true },
      ],
    })

    const result = await getLearningHistory({
      applicationRoot: "/app",
      cliPath: "/app/replica-learning.mjs",
      learningId: "mem_1",
      nodePath: "/node",
      repositoryId: "11111111-2222-4333-8444-555555555555",
      repositoryScope: "github.com/repositories/123",
      root: "/private/learning",
      staticDirectories: [],
    })

    expect(result.decisions.map(({ version, change, by }) => [version, change, by])).toEqual([
      [1, "proposed", "agent:x"],
      [2, "accepted", "mona"],
      [3, "edited", "mona"],
      [5, "edited", "mona"],
      [6, "retired", null],
      [7, "reinstated", null],
    ])
    expect(result.decisions[2]?.reason).toBe("Clearer wording.")
    expect(vi.mocked(runLearningCommand).mock.calls[0]?.[0]).toEqual(
      expect.arrayContaining(["show", "mem_1", "--history"]),
    )
  })

  it("does not request unfiltered observations when references have no event IDs", async () => {
    vi.mocked(runLearningCommand)
      .mockResolvedValueOnce({
        withheld: false,
        record: {
          evidence: [
            {
              episodeId: "episode-1",
              eventIds: [],
              source: { kind: "hub_review_comments", commentId: 101 },
            },
          ],
        },
        versions: [],
      })
      .mockResolvedValueOnce({ events: [] })
    const resolveEvidence = vi.fn().mockResolvedValue([{ referenceIndex: 0, evidence: [] }])

    await getLearningHistory({
      applicationRoot: "/app",
      cliPath: "/app/replica-learning.mjs",
      evidenceSource: { resolveEvidence },
      learningId: "mem_1",
      nodePath: "/node",
      repositoryId: "11111111-2222-4333-8444-555555555555",
      repositoryScope: "github.com/repositories/123",
      root: "/private/learning",
      staticDirectories: [],
    })

    expect(vi.mocked(runLearningCommand)).toHaveBeenCalledOnce()
  })

  it("loads every distinct evidence event in batches of at most 100", async () => {
    const eventIds = Array.from({ length: 201 }, (_, index) => `event-${index}`)
    eventIds[0] = "-legacy-id"
    const references = [
      {
        episodeId: "episode-1",
        eventIds: eventIds.slice(0, 100),
        source: { kind: "hub_review_comments", commentId: 101 },
      },
      {
        episodeId: "episode-1",
        eventIds: eventIds.slice(99),
        source: { kind: "hub_review_comments", commentId: 102 },
      },
    ]
    const eventsByBatch = [
      eventIds.slice(0, 100),
      eventIds.slice(100, 200),
      eventIds.slice(200),
    ].map((batch) =>
      batch.map((id) => ({
        id,
        episodeId: "episode-1",
        at: "2026-11-01T00:00:00.000Z",
        payload: { commentId: 101, body: "A reviewed comment." },
      })),
    )
    vi.mocked(runLearningCommand)
      .mockResolvedValueOnce({
        withheld: false,
        record: { evidence: [references[0]], contradictions: [references[1]] },
        versions: [],
      })
      .mockResolvedValueOnce({ events: eventsByBatch[0] })
      .mockResolvedValueOnce({ events: eventsByBatch[1] })
      .mockResolvedValueOnce({ events: eventsByBatch[2] })
    const resolvedEvidence = references.map((_, referenceIndex) => ({
      referenceIndex,
      evidence: [
        {
          eventId: eventIds[referenceIndex],
          commentId: 101 + referenceIndex,
          body: "A reviewed comment.",
          authorLogin: "mona",
          authorAvatarUrl: null,
          prototypeId: "22222222-3333-4444-8555-666666666666",
          prototypeName: "Prototype",
          createdAt: "2026-11-01T00:00:00.000Z",
        },
      ],
    }))
    const resolveEvidence = vi.fn().mockResolvedValue(resolvedEvidence)

    const result = await getLearningHistory({
      applicationRoot: "/app",
      cliPath: "/app/replica-learning.mjs",
      evidenceSource: { resolveEvidence },
      learningId: "mem_1",
      nodePath: "/node",
      repositoryId: "11111111-2222-4333-8444-555555555555",
      repositoryScope: "github.com/repositories/123",
      root: "/private/learning",
      staticDirectories: [],
    })

    const observationCalls = vi
      .mocked(runLearningCommand)
      .mock.calls.filter(([args]) => args[0] === "observations")
    const expectedBatches = [eventIds.slice(0, 100), eventIds.slice(100, 200), eventIds.slice(200)]
    expect(observationCalls).toHaveLength(expectedBatches.length)
    for (const [index, batch] of expectedBatches.entries()) {
      expect(runLearningCommand).toHaveBeenNthCalledWith(
        index + 2,
        [
          "observations",
          "--purpose",
          "review",
          ...batch.map((eventId) => `--event=${eventId}`),
          "--dir",
          "/private/learning/repositories/repo",
          "--repository",
          "github.com/repositories/123",
          "--legacy-repository",
          "github.com/repositories/11111111-2222-4333-8444-555555555555",
        ],
        { cliPath: "/app/replica-learning.mjs", nodePath: "/node" },
      )
    }
    expect(resolveEvidence).toHaveBeenCalledOnce()
    expect(resolveEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        repositoryId: "11111111-2222-4333-8444-555555555555",
        references,
        events: eventsByBatch.flat(),
      }),
    )
    expect(result.evidence.map(({ eventId }) => eventId)).toEqual([eventIds[0]])
    expect(result.contradictions.map(({ eventId }) => eventId)).toEqual([eventIds[1]])
  })

  it("counts Solo references without passing session observations to Hub evidence resolution", async () => {
    const references = [
      {
        episodeId: "solo-episode",
        eventIds: ["solo-event"],
        source: { kind: "solo_agent_chat" },
      },
      {
        episodeId: "review-episode",
        eventIds: ["review-event"],
        source: { kind: "hub_review_comments", commentId: 101 },
      },
    ]
    const reviewEvent = {
      id: "review-event",
      episodeId: "review-episode",
      at: "2026-11-01T00:00:00.000Z",
      payload: { commentId: 101, body: "A reviewed comment." },
    }
    vi.mocked(runLearningCommand)
      .mockResolvedValueOnce({
        withheld: false,
        record: { evidence: [references[1]], contradictions: [references[0]] },
        versions: [],
      })
      .mockResolvedValueOnce({
        events: [
          reviewEvent,
          {
            id: "solo-event",
            episodeId: "solo-episode",
            at: "2026-11-01T00:00:00.000Z",
            payload: { text: "Private session text." },
          },
        ],
      })
    const resolvedEvidence = {
      eventId: "review-event",
      commentId: 101,
      body: "A reviewed comment.",
      authorLogin: "mona",
      authorAvatarUrl: null,
      prototypeId: "22222222-3333-4444-8555-666666666666",
      prototypeName: "Prototype",
      createdAt: "2026-11-01T00:00:00.000Z",
    }
    const resolveEvidence = vi
      .fn()
      .mockResolvedValue([{ referenceIndex: 0, evidence: [resolvedEvidence] }])

    const result = await getLearningHistory({
      applicationRoot: "/app",
      cliPath: "/app/replica-learning.mjs",
      evidenceSource: { resolveEvidence },
      learningId: "mem_1",
      nodePath: "/node",
      repositoryId: "11111111-2222-4333-8444-555555555555",
      repositoryScope: "github.com/repositories/123",
      root: "/private/learning",
      staticDirectories: [],
    })

    expect(resolveEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        references: [references[1], references[0]],
        events: [reviewEvent],
      }),
    )
    expect(result).toMatchObject({
      evidence: [resolvedEvidence],
      otherEvidenceCount: 0,
      contradictions: [],
      otherContradictionsCount: 1,
    })
    expect(JSON.stringify(result)).not.toContain("Private session text.")
  })
  it("shows earlier wording with its own scores and only open suggested updates", async () => {
    const outcome = {
      commitSha: "a".repeat(40),
      prototypeId: "proto_1",
      efficiency: 2,
      followed: "followed",
      reasoning: "The labels moved inside the fields.",
      issue: "The rule did not say where the label goes.",
      scoredAt: "2026-11-05T00:00:00.000Z",
      inputs: ["build_diff"],
    }
    const open = {
      id: "upd_open",
      state: "open",
      issue: "The rule did not say where the label goes.",
      content: "Put labels above inputs.",
      reasoning: "Builds kept placing labels inside inputs.",
      support: ["score_new"],
    }
    vi.mocked(runLearningCommand)
      .mockResolvedValueOnce({
        withheld: false,
        record: {},
        versions: [
          { version: 1, state: "accepted", contentDigest: "old", content: "Label fields." },
          // Wording changed before approval never reached agents.
          { version: 2, state: "proposed", contentDigest: "draft", content: "Label it." },
          { version: 3, state: "accepted", contentDigest: "new", content: "Label every field." },
        ],
      })
      .mockResolvedValueOnce({
        outcomes: [
          { ...outcome, id: "score_old", usedLearningId: "use_1", version: 1 },
          {
            ...outcome,
            id: "score_new",
            usedLearningId: "use_2",
            version: 3,
            commitSha: "b".repeat(64),
          },
        ],
      })
      .mockResolvedValueOnce({
        updates: [
          { ...open, id: "upd_dismissed", state: "dismissed" },
          // The package hides wording whose scores may no longer be read.
          { id: "upd_withheld", state: "open", withheld: true, support: [] },
          open,
        ],
      })

    const result = await getLearningHistory({
      applicationRoot: "/app",
      cliPath: "/app/replica-learning.mjs",
      learningId: "mem_1",
      nodePath: "/node",
      repositoryId: "11111111-2222-4333-8444-555555555555",
      repositoryScope: "github.com/repositories/123",
      root: "/private/learning",
      staticDirectories: [],
    })

    expect(result.outcomes.map(({ id }) => id)).toEqual(["score_new"])
    expect(result.earlierGuidance).toEqual([
      {
        version: 1,
        title: null,
        content: "Label fields.",
        outcomes: [expect.objectContaining({ id: "score_old" })],
      },
    ])
    expect(result.updates).toEqual([
      {
        id: "upd_open",
        issue: "The rule did not say where the label goes.",
        title: null,
        content: "Put labels above inputs.",
        reasoning: "Builds kept placing labels inside inputs.",
        support: [expect.objectContaining({ id: "score_new", commitSha: "b".repeat(64) })],
      },
    ])
  })

  it("counts distinct local sessions rather than fetching their private messages", async () => {
    function session(sessionId: string, episodeId: string) {
      return { episodeId, eventIds: [episodeId], source: { kind: "agent_session", sessionId } }
    }
    vi.mocked(runLearningCommand).mockResolvedValue({
      withheld: false,
      record: {
        evidence: [
          session("private-session-a", "note-a"),
          session("private-session-a", "note-b"),
          session("private-session-b", "chat-b"),
        ],
        contradictions: [session("private-session-a", "note-c")],
      },
    })
    const result = await getLearningHistory({
      cliPath: "/cli",
      nodePath: "/node",
      repositoryId: "repo",
      repositoryScope: "github.com/repositories/123",
      learningId: "mem_1",
      root: "/private",
      soloDirectory: "/checkout/.replica/learning",
      soloStoreKey: `sha256:${"c".repeat(64)}`,
      staticDirectories: [],
      evidenceSource: { resolveEvidence: vi.fn() },
    })
    expect(result).toMatchObject({
      sessions: { supporting: 2, opposing: 1 },
      evidence: [],
      otherEvidenceCount: 0,
      contradictions: [],
      otherContradictionsCount: 0,
    })
    expect(JSON.stringify(result)).not.toContain("private-session")
    expect(runLearningCommand).toHaveBeenCalledOnce()
  })
})
