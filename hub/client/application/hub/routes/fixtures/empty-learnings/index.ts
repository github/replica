import type { LearningsResponse } from "@application/hub/learnings-contracts/types"

export function emptyLearnings(
  administerHub = false,
): Extract<LearningsResponse, { accessDenied: false }> {
  return {
    accessDenied: false,
    repository: { id: "2001", nameWithOwner: "github/prototype", defaultBranch: "main" },
    capabilities: { administerHub, administerRepository: true },
    permissions: { viewEvidence: true, decide: true, requestRun: true },
    copilot: { state: "connected", connectedBy: "octocat" },
    automaticRunsEnabled: false,
    solo: false,
    localLearningSetupNeeded: false,
    activity: [],
    today: new Date().toISOString().slice(0, 10),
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
}
