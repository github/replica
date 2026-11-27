import type { RepositoryWorkspaceData } from "@features/repository-workspace/types"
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
      /** Only for Hubs without daily runs, which otherwise could never find learnings. */
      run: { path: string } | null
      agentsPath: string | null
      /** Null for people who can change neither the budget nor this repository. */
      evaluationsPath: string | null
      loadError: string | null
      identityNotice: string | null
      library: LearningsLibraryData
    })
