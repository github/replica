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
      /** Explains that a local checkout's learnings come from Solo rather than Hub. */
      soloNotice: string | null
      /** Setup command for a local checkout that does not have Solo configured yet. */
      localLearningSetupCommand: string | null
      activity: LearningActivityDay[]
      today: string
      /** An explicit run can establish first-run consent even when daily runs are on. */
      run: { path: string } | null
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
      evaluationsPath: string | null
      loadError: string | null
      identityNotice: string | null
      library: LearningsLibraryData
    })
