import type { CurrentSessionDependencies } from "../auth/types.ts"
import type { ProductViewer } from "../product/types.ts"
import type {
  EarlierLearningGuidance,
  LearningOutcome,
  LearningUpdateSuggestion,
  AcceptedLearning,
  AppliedLearning,
  LearningActivityDay,
  LearningDecision,
  LearningDecisionRecord,
  LearningEvidence,
  LearningSuggestion,
  RejectedLearning,
} from "../../../domains/learning/types.ts"

export type {
  AcceptedLearning,
  LearningDecision,
  LearningDecisionRecord,
  LearningEvidence,
  LearningSuggestion,
  RejectedLearning,
}

interface LearningHistory {
  outcomes: LearningOutcome[]
  sessions?: { supporting: number; opposing: number }
  updateNeedsMoreEvidence: boolean
  earlierGuidance: EarlierLearningGuidance[]
  updates: LearningUpdateSuggestion[]
  decisions: LearningDecisionRecord[]
  evidence: LearningEvidence[]
  otherEvidenceCount: number
  contradictions: LearningEvidence[]
  otherContradictionsCount: number
}

export interface LearningRun {
  id: number
  startedAt: string
  startedBy: { type: "daily" } | { type: "user"; login: string } | { type: "unknown" }
  state: "queued" | "running" | "succeeded" | "failed"
  result:
    | {
        type: "succeeded"
        commentsConsidered: number
        commentsLabeled: number
        commentsRemaining: number
        suggestions: number
        suggestionsRemaining: number
      }
    | { type: "failed"; summary: string }
    | null
  usage: { credits: string; requests: number } | null
}

interface EvaluationBudget {
  monthlyBudgetCredits: string
  /** What scoring has spent this calendar month in UTC, across every repository. */
  usedCredits: string
}

interface RepositoryEvaluationSettings {
  enabled: boolean
  screenshots: { allowed: boolean; changedBy: string | null; changedAt: string | null }
  notes: { allowed: boolean; changedBy: string | null; changedAt: string | null }
  reviewComments: { allowed: boolean; changedBy: string | null; changedAt: string | null }
}

interface HostedActivityDay {
  date: string
  runs: number
  commentsAnalyzed: number
  commentsTagged: number
  suggestions: number
  lastRun?: {
    state: "succeeded" | "failed"
    startedAt: string
    startedBy: LearningRun["startedBy"]
  }
}

export type LearningShareCandidate = { repositoryId: string; learningId: string; digest: string }

export interface SharedLearning {
  id: string
  title: string | null
  content: string | null
  source: string
  sharedBy: string | null
  sharedAt: string
  status: "recalled" | "budget-excluded"
}

export interface LearningsRouteDependencies {
  withSharedLearnings(
    repositoryId: string,
    candidates: LearningShareCandidate[],
    send: (current: () => SharedLearning[]) => Promise<void>,
  ): Promise<void>
  applicationOrigin: string
  automaticRunsEnabled: boolean
  currentSession: CurrentSessionDependencies
  findRepository(
    viewer: ProductViewer,
    repositoryId: string,
  ): Promise<{
    id: string
    nameWithOwner: string
    defaultBranch: string
  } | null>
  authorizeRepositoryAdministration(input: {
    membershipId: string
    repositoryId: string
  }): Promise<boolean>
  auditRepositoryAdministrationDenial(input: {
    actorMembershipId: string
    operation:
      | "learning_share"
      | "learning_overview"
      | "learning_run"
      | "learning_decision"
      | "learning_settings"
    repositoryId: string
  }): Promise<void>
  getOverview(input: {
    repositoryId: string
    viewer: string
    includeShareEligibility?: boolean
  }): Promise<{
    administratorFollowUp?: string | null
    canShareAcrossHub?: boolean
    loadError: string | null
    solo: boolean
    localLearningSetupNeeded: boolean
    identityReviewCount: number
    suggestions: LearningSuggestion[]
    learnings: AcceptedLearning[]
    rejected: RejectedLearning[]
    sharedCandidates?: LearningShareCandidate[]
    recall: { text: string; count: number }
  }>
  /** Prepare the scoped history, then project it under current consent after reader checks. */
  prepareHistory(input: {
    repositoryId: string
    learningId: string
  }): Promise<() => Promise<LearningHistory>>
  getAppliedLearnings(input: {
    repositoryId: string
    prototypeId: string
    commitSha: string
  }): Promise<AppliedLearning[]>
  /** Reads a consented screenshot, with the grant that allowed it. */
  readScreenshot(input: {
    repositoryId: string
    sha256: string
  }): Promise<{ bytes: Uint8Array; grantId: string } | null>
  isScreenshotGrantActive(input: { repositoryId: string; grantId: string }): Promise<boolean>
  getEvaluationBudget(repositoryId: string): Promise<EvaluationBudget>
  getEvaluationSettings(repositoryId: string): Promise<RepositoryEvaluationSettings>
  changeEvaluationSettings(input: {
    repositoryId: string
    actor: string
    actorMembershipId: string
    sessionDigest: string
    enabled?: boolean
    screenshots?: boolean
  }): Promise<{ notice: string }>
  changeEvaluationBudget(input: {
    actorMembershipId: string
    sessionDigest: string
    monthlyBudgetCredits: string
  }): Promise<{ notice: string }>
  getLearningSettings(repositoryId: string): Promise<{
    notes: { allowed: boolean; changedBy: string | null; changedAt: string | null }
    reviewComments: { allowed: boolean; changedBy: string | null; changedAt: string | null }
  }>
  changeLearningSettings(input: {
    repositoryId: string
    actor: string
    actorMembershipId: string
    sessionDigest: string
    notes?: boolean
    reviewComments?: boolean
  }): Promise<{
    notes: { allowed: boolean; changedBy: string | null; changedAt: string | null }
    reviewComments: { allowed: boolean; changedBy: string | null; changedAt: string | null }
  }>
  getCopilot(): Promise<
    | { state: "connected"; connectedBy: string | null }
    | { state: "not-connected" }
    | { state: "refused"; refusedAt: string | null }
  >
  listRuns(repositoryId: string): Promise<{
    needsReviewConsent: boolean
    runs: LearningRun[]
    usageCredits: string
    active: { scheduled: boolean; state: "QUEUED" | "RUNNING" } | null
  }>
  listLocalActivity(repositoryId: string, from: Date, through: Date): Promise<LearningActivityDay[]>
  listHostedActivity(
    repositoryId: string,
    from: Date,
    through: Date,
    includeLastRun: boolean,
  ): Promise<HostedActivityDay[]>
  requestRun?: (input: {
    actorMembershipId: string
    repositoryId: string
    requestedById: string
    sessionDigest: string
  }) => Promise<{ notice: string }>
  share(
    input: {
      repositoryId: string
      learningId: string
      actorMembershipId: string
      sessionDigest: string
    } & ({ shared: true; digest: string } | { shared: false }),
  ): Promise<{ notice: string }>
  decide(input: {
    repositoryId: string
    learningId: string
    actor: string
    actorMembershipId: string
    decision: LearningDecision
    sessionDigest: string
  }): Promise<{ notice: string }>
  redactComment(input: {
    repositoryId: string
    commentId: number
    actorLogin: string
  }): Promise<void>
  serializeReviewCommentDeletion<T>(operation: () => Promise<T>): Promise<T>
}
