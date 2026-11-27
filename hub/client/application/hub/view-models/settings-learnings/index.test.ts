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

    const result = settingsLearnings(administrator.workspace, state, null)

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
      usageCredits: "0",
      runAvailable: true,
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
    expect(result.run).toEqual({ path: "/repositories/2001/learnings/runs" })
    expect(result.administrationLinks).toEqual([])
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

  it("leaves finding learnings to the daily run when Hub has one", () => {
    const state = mockState(false)

    const result = settingsLearnings(
      state.workspace,
      { ...state.learnings, automaticRunsEnabled: true },
      location,
      null,
    )

    if (result.accessDenied) throw new Error("Expected repository learning access.")
    expect(result.run).toBeNull()
  })
})
