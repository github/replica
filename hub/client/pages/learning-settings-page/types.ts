import type { RepositoryWorkspaceData } from "@features/repository-workspace/types"

interface LearningSettingRecord {
  allowed: boolean
  changedBy: string | null
  changedAt: string | null
}

export interface LearningSettingsPageData extends RepositoryWorkspaceData {
  repositoryName: string
  learningsPath: string
  enabled: boolean
  screenshots: LearningSettingRecord
  monthlyBudgetCredits: string
  usedCredits: string
  permissions: { changeBudget: boolean; changeRepository: boolean }
  notes: LearningSettingRecord
  reviewComments: LearningSettingRecord
}

export type LearningSettingsChange =
  | { notes: boolean }
  | { reviewComments: boolean }
  | { enabled: boolean }
  | { screenshots: boolean }
  | { monthlyBudgetCredits: string }
