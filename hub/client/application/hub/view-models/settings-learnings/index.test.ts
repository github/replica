import { describe, expect, it } from "vitest"

import type { WorkspaceResponse } from "@application/hub/contracts/types"
import type { LearningsResponse } from "@application/hub/learnings-contracts/types"
import { emptyLearnings } from "@application/hub/routes/fixtures/empty-learnings"

import { settingsLearnings } from "."

const location = { pathname: "/repositories/2001/learnings", search: "" }
const repository = {
  id: "2001",
  nameWithOwner: "github/prototype",
  defaultBranch: "main",
}
const workspace = {
  capabilities: {
    administerHub: true,
    createPrototypes: true,
    manageSharing: true,
    reviewPrototypes: true,
  },
  repositories: [repository],
  viewer: {
    id: "viewer-1",
    login: "mona",
    name: "Mona",
    provider: "github",
  },
} as WorkspaceResponse

function mockState(administerHub: boolean) {
  return {
    workspace,
    learnings: emptyLearnings(administerHub),
  }
}

describe("settingsLearnings()", () => {
  it("preserves successful follow-up messages without describing them as read failures", () => {
    const administrator = mockState(true)
    const message = "Rebuild the learning because its review evidence was removed."
    const state = { ...administrator.learnings, loadError: message }

    const result = settingsLearnings(administrator.workspace, state, location, null)

    expect(result.accessDenied).toBe(false)
    if (result.accessDenied) throw new Error("The administrator must receive Learnings.")
    expect(result.loadError).toBe(message)
  })

  it("uses repository permissions for learning actions and Hub administration for navigation", () => {
    const state: LearningsResponse = {
      accessDenied: false,
      repository,
      capabilities: { administerHub: false, administerRepository: true },
      permissions: { viewEvidence: true, decide: true, requestRun: true },
      copilot: { state: "connected", connectedBy: null },
      automaticRunsEnabled: false,
      solo: false,
      localLearningSetupNeeded: false,
      activity: [
        { date: "2026-11-09", runs: 2, commentsAnalyzed: 3, commentsTagged: 1, suggestions: 1 },
        {
          date: "2026-11-10",
          runs: 3,
          commentsAnalyzed: 6,
          commentsTagged: 2,
          suggestions: 1,
          lastRun: {
            state: "failed",
            startedAt: "2026-11-10T12:00:00Z",
            startedBy: { type: "user", login: "mona" },
          },
        },
      ],
      today: "2026-11-10",
      usageCredits: "0",
      runAvailable: true,
      firstRunNeeded: false,
      loadError: null,
      identityReviewCount: 0,
      suggestions: [],
      learnings: [],
      rejected: [],
      recall: { text: "", count: 0 },
      runs: [],
    }

    const result = settingsLearnings(workspace, state, location, null)

    expect(result.accessDenied).toBe(false)
    if (result.accessDenied) throw new Error("Expected repository learning access.")
    expect(result.run?.path).toBe("/repositories/2001/learnings/runs")
    expect(result.activity).toEqual([
      { ...state.activity[0], runState: "aggregate", startedAt: null, startedBy: null },
      {
        date: "2026-11-10",
        runs: 3,
        commentsAnalyzed: 6,
        commentsTagged: 2,
        suggestions: 1,
        runState: "failed",
        startedAt: "2026-11-10T12:00:00Z",
        startedBy: "@mona",
      },
    ])
    expect(result.administrationLinks).toEqual([])
  })

  it("maps Solo activity to runs started by your agent", () => {
    const state = mockState(false)
    const activity = {
      date: "2026-11-18",
      runState: "succeeded" as const,
      startedAt: "2026-11-18T16:30:00Z",
      startedBy: { type: "agent" as const },
      commentsAnalyzed: 3,
      commentsTagged: 2,
      suggestions: 1,
    }

    const result = settingsLearnings(
      state.workspace,
      { ...state.learnings, solo: true, activity: [activity] },
      location,
      null,
    )

    if (result.accessDenied) throw new Error("Expected repository learning access.")
    expect(result.activity).toEqual([{ ...activity, startedBy: "your agent" }])
  })

  it("keeps Hub administration navigation for a denied repository", () => {
    const state: LearningsResponse = {
      accessDenied: true,
      repository,
      capabilities: { administerHub: true, administerRepository: false },
    }

    const result = settingsLearnings(workspace, state, location, null)

    expect(result.accessDenied).toBe(true)
    expect(result.administrationLinks).not.toEqual([])
    expect(result).not.toHaveProperty("library")
    expect(result).not.toHaveProperty("run")
  })

  it("links a Hub administrator to Copilot setup without granting a repository run", () => {
    const result = settingsLearnings(
      workspace,
      {
        ...emptyLearnings(true),
        capabilities: { administerHub: true, administerRepository: false },
        permissions: { viewEvidence: true, decide: false, requestRun: false },
        copilot: { state: "not-connected" },
        runAvailable: false,
        usageCredits: null,
      },
      location,
      null,
    )

    expect(result).toMatchObject({ copilotPath: "/settings/copilot", run: null })
  })

  it("offers a run regardless of daily runs but asks for consent only when needed", () => {
    const state = mockState(false)
    const daily = { ...state.learnings, automaticRunsEnabled: true }
    const withoutHistory = settingsLearnings(state.workspace, daily, location, null)
    const needsConsent = settingsLearnings(
      state.workspace,
      {
        ...daily,
        firstRunNeeded: true,
        runs: [
          {
            id: 1,
            startedBy: { type: "daily" },
            startedAt: "2026-11-09T12:00:00Z",
            state: "failed",
            result: { type: "failed", summary: "Review consent is missing." },
            usage: null,
          },
        ],
      },
      location,
      null,
    )

    expect(withoutHistory).toMatchObject({
      run: { path: "/repositories/2001/learnings/runs" },
      firstRunNotice: null,
    })
    if (needsConsent.accessDenied) throw new Error("Expected repository learning access.")
    expect(needsConsent.run?.path).toBe("/repositories/2001/learnings/runs")
    expect(needsConsent.firstRunNotice).toMatch(/allow Hub to learn from .*review comments/i)
  })
})
