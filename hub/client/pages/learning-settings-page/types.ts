import type { RepositoryWorkspaceData } from "@features/repository-workspace/types"

export interface LearningSettingRecord {
  allowed: boolean
  changedBy: string | null
  changedAt: string | null
}

export interface LearningSettingsPageData extends RepositoryWorkspaceData {
  repositoryName: string
  learningsPath: string
  monthlyBudgetCredits: string
  usedCredits: string
  changeBudget: boolean
  repositorySettings: {
    enabled: boolean
    screenshots: LearningSettingRecord
    notes: LearningSettingRecord
    reviewComments: LearningSettingRecord
  } | null
}

export type LearningSettingsChange =
  | { notes: boolean }
  | { reviewComments: boolean }
  | { enabled: boolean }
  | { screenshots: boolean }
  | { monthlyBudgetCredits: string }
