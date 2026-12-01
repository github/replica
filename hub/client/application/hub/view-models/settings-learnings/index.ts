import type { LearningsPageData } from "@pages/learnings-page/types"
import type { WorkspaceResponse } from "@application/hub/contracts/types"
import type {
  LearningHistoryResponse,
  LearningsResponse,
} from "@application/hub/learnings-contracts/types"
import type { LearningActivityDay } from "@features/learning-activity-grid/types"

import { learningsLibrary } from "../learnings-library"
import { repositoryWorkspace } from "../repository-workspace"

export function settingsLearnings(
  workspace: WorkspaceResponse,
  state: LearningsResponse,
  location: { pathname: string; search: string },
  history: LearningHistoryResponse | null,
): LearningsPageData {
  const repository = state.repository
  const repositoryId = state.repository.id
  const currentWorkspace = {
    ...workspace,
    capabilities: {
      createPrototypes: workspace.capabilities?.createPrototypes ?? false,
      reviewPrototypes: workspace.capabilities?.reviewPrototypes ?? false,
      manageSharing: workspace.capabilities?.manageSharing ?? false,
      administerHub: state.capabilities.administerHub,
    },
  }
  const shared = {
    ...repositoryWorkspace(currentWorkspace, repository),
    selectedSection: "learnings" as const,
    pageTitle: "Learnings",
    alert: null,
    notice: null,
    accessDeniedLabel: "You do not have permission to view this repository's learnings.",
  }
  if (state.accessDenied) return { ...shared, accessDenied: true }
  const copilotWarning = state.solo
    ? null
    : state.copilot.state === "not-connected"
      ? "Learnings stays off until a Hub administrator connects Copilot."
      : state.copilot.state === "refused"
        ? `Copilot refused Hub's Copilot token${
            state.copilot.refusedAt
              ? ` on ${new Intl.DateTimeFormat("en-US", { dateStyle: "long" }).format(
                  new Date(state.copilot.refusedAt),
                )}`
              : ""
          }, so Hub stopped looking for learnings until the token is replaced or checked again on the Copilot page. You can still decide on suggestions, and agents still get accepted learnings.`
        : null
  const activity: LearningActivityDay[] = state.activity.map((day) => {
    if (!("runs" in day)) return { ...day, startedBy: "your agent" }
    const { lastRun, ...counts } = day
    if (!lastRun) return { ...counts, runState: "aggregate", startedAt: null, startedBy: null }
    return {
      ...counts,
      runState: lastRun.state,
      startedAt: lastRun.startedAt,
      startedBy:
        lastRun.startedBy.type === "daily"
          ? "the daily schedule"
          : lastRun.startedBy.type === "user"
            ? `@${lastRun.startedBy.login}`
            : null,
    }
  })
  return {
    ...shared,
    accessDenied: false,
    copilotWarning,
    copilotPath: copilotWarning && state.capabilities.administerHub ? "/settings/copilot" : null,
    firstRunNotice:
      state.firstRunNeeded && state.permissions.requestRun && !state.solo
        ? "Choose Find learnings now to allow Hub to learn from this repository's review comments. You can review what this enables before confirming."
        : null,
    soloNotice:
      state.solo && !state.localLearningSetupNeeded
        ? "This checkout uses local learning mode. Your agent looks for new learnings after each session, and agents here get the ones you accept."
        : null,
    localLearningSetupCommand: state.localLearningSetupNeeded
      ? "node <replica-checkout>/packages/learning/bin/replica-learning.mjs setup"
      : null,
    activity,
    today: state.today,
    // Hub serves agents only for GitHub repositories, so local ones offer no setup.
    agentsPath: workspace.repositories.find(({ id }) => id === repositoryId)?.capabilities?.local
      ? null
      : `/repositories/${repositoryId}/learnings/agents`,
    settingsPath:
      !state.solo && (state.capabilities.administerRepository || state.capabilities.administerHub)
        ? `/repositories/${repositoryId}/learnings/settings`
        : null,
    // Keep an explicit run available so repository admins can establish first-run consent.
    run:
      !state.solo && state.permissions.requestRun && state.runAvailable
        ? {
            path: `/repositories/${repositoryId}/learnings/runs`,
            repositoryName: repository.nameWithOwner,
          }
        : null,
    runHistory:
      !state.solo && state.capabilities.administerRepository && state.runs.length > 0
        ? {
            credits: state.usageCredits,
            runs: state.runs.map((run) => ({
              id: run.id,
              state: {
                queued: "Queued",
                running: "Running",
                succeeded: "Finished",
                failed: "Failed",
              }[run.state],
              started: [
                new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(
                  new Date(run.startedAt),
                ),
                run.startedBy.type === "user"
                  ? `@${run.startedBy.login}`
                  : run.startedBy.type === "daily"
                    ? "Daily run"
                    : null,
              ]
                .filter(Boolean)
                .join(" · "),
              result:
                run.result?.type === "failed"
                  ? run.result.summary
                  : run.result
                    ? `Comments analyzed: ${run.result.commentsConsidered}. Labeled: ${run.result.commentsLabeled}. Suggestions: ${run.result.suggestions}.`
                    : null,
              usage: run.usage
                ? `${run.usage.credits} AI credits (${run.usage.requests} ${run.usage.requests === 1 ? "request" : "requests"})`
                : null,
            })),
          }
        : null,
    loadError: state.loadError,
    identityNotice:
      state.identityReviewCount > 0
        ? "Earlier suggestions or accepted learnings need identity revalidation. Hub keeps their history, but agents cannot use those versions. Review any suggestions Hub rebuilds the next time it looks for learnings."
        : null,
    library: learningsLibrary(state, location, history),
  }
}
