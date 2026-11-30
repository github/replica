import type { RepositoryWorkspaceData } from "@features/repository-workspace/types"

interface LearningSettingRecord {
  allowed: boolean
  changedBy: string | null
  changedAt: string | null
}

export interface LearningSettingsPageData extends RepositoryWorkspaceData {
  repositoryName: string
  learningsPath: string
  notes: LearningSettingRecord
  reviewComments: LearningSettingRecord
}

export type LearningSettingsChange = { notes: boolean } | { reviewComments: boolean }
