import type { RepositoryWorkspaceData } from "@features/repository-workspace/types"
import type { LearningActivityDay } from "@features/learning-activity-grid/types"
import type { LearningsLibraryData } from "@features/learnings-library/types"

type SharedLearningsPageData = RepositoryWorkspaceData & {
  pageTitle: string
  alert: string | null
  notice: string | null
  accessDeniedLabel: string
}

export type LearningsPageData =
  | (SharedLearningsPageData & { accessDenied: true })
  | (SharedLearningsPageData & {
      accessDenied: false
      /** Why Hub cannot look for learnings right now, such as a refused Copilot token. */
      copilotWarning: string | null
      copilotPath: string | null
      firstRunNotice: string | null
      /** Explains that the checkout uses local learning mode rather than Hub. */
      soloNotice: string | null
      /** Setup command for a checkout that does not have local learning configured yet. */
      localLearningSetupCommand: string | null
      activity: LearningActivityDay[]
      today: string
      run: { path: string; repositoryName: string } | null
      runHistory: {
        credits: string | null
        runs: {
          id: number
          state: string
          started: string
          result: string | null
          usage: string | null
        }[]
      } | null
      agentsPath: string | null
      /** Null for people who can change neither the budget nor this repository. */
      settingsPath: string | null
      loadError: string | null
      identityNotice: string | null
      library: LearningsLibraryData
    })
