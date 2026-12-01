export interface LearningEvidence {
  eventId: string
  commentId: number
  body: string | null
  authorLogin: string
  authorAvatarUrl: string | null
  prototypeId: string
  prototypeName: string
  createdAt: string
}

export interface LearningSuggestion {
  sessions?: { supporting: number; opposing: number }
  id: string
  title: string | null
  content: string
  reviewDigest: string
  support: { reviewers: number; prototypes: number } | null
  replaces: Array<{ id: string; content: string | null }>
  evidence: LearningEvidence[]
  otherEvidenceCount: number
  contradictions: LearningEvidence[]
  otherContradictionsCount: number
}

export interface AcceptedLearning {
  id: string
  title: string | null
  content: string | null
  /** The exact version a person edits or retires, so a stale page cannot overwrite it. */
  digest: string | null
  acceptedBy: string | null
  acceptedAt: string | null
  edited: boolean
  status: "recalled" | "not-recalled" | "budget-excluded" | "damaged" | "identity-review"
}

/** A learning a person turned down or stopped using, kept so it can be reinstated. */
export interface RejectedLearning {
  id: string
  title: string | null
  content: string | null
  digest: string | null
  state: "rejected" | "retired"
  replaces: Array<{ id: string; content: string | null }>
  decidedBy: string | null
  decidedAt: string | null
  reason: string | null
}

/** One decision in a learning's history, oldest first. */
export interface LearningDecisionRecord {
  version: number
  state: "proposed" | "accepted" | "rejected" | "retired"
  change: "proposed" | "accepted" | "edited" | "reinstated" | "rejected" | "retired"
  by: string | null
  at: string | null
  reason: string | null
}

export type LearningDecision =
  | { decision: "accept"; digest: string; content?: string }
  | { decision: "reject"; digest: string; reason: string }
  | { decision: "retire"; reason: string }
  | { decision: "edit"; digest: string; title?: string; content?: string; reason: string }
  | { decision: "reinstate"; digest: string; reason: string }
  | {
      decision: "apply_update"
      proposalId: string
      title?: string
      content?: string
      reason: string
    }
  | { decision: "dismiss_update"; proposalId: string; reason: string }

/** How one use of a learning was scored, with the Build it judged. */
export type LearningOutcome = Omit<
  ReportedLearningOutcome,
  "commitSha" | "prototypeId" | "before" | "after"
> & {
  build: { prototypeId: string; prototypeName: string; number: number }
  before?: { sha256: string; route: string }
  after?: { sha256: string; route: string }
}

/** How one use of a learning was scored, as the package recorded it. */
export interface ReportedLearningOutcome {
  id: string
  /** Whether a reviewer confirmed the work before it was scored. */
  source: "automated" | "reviewer_confirmed"
  commitSha: string
  prototypeId: string | null
  /** 4 is best. 1 and 2 come with an issue. */
  efficiency: number
  followed: "followed" | "not_followed" | "unclear"
  reasoning: string
  issue: string | null
  scoredAt: string
  before?: ReportedScreenshot
  after?: ReportedScreenshot
}

/** Suggested new wording for an accepted learning, waiting for an administrator. */
export interface LearningUpdateSuggestion<Support = LearningOutcome["build"]> {
  id: string
  issue: string
  title: string | null
  content: string
  reasoning: string
  /** Where the issue showed: the scores as reported, or the Builds people can open. */
  support: Support[]
}

/** Wording agents were given before the current version, with how it was scored. */
export interface EarlierLearningGuidance<Outcome = LearningOutcome> {
  version: number
  title: string | null
  content: string
  outcomes: Outcome[]
}

export interface LearningActivityDay {
  date: string
  runState: "succeeded" | "failed"
  startedAt: string
  startedBy: { type: "agent" }
  commentsAnalyzed: number
  commentsTagged: number
  suggestions: number
}

/** A learning an agent said it applied in a Build, with screenshots it may show. */
export type AppliedLearning = {
  id: string
  title: string | null
  version: number | null
  before?: { sha256: string; route: string }
  after?: { sha256: string; route: string }
}

/** An applied learning as reported, with the consent each screenshot was taken under. */
export type ReportedAppliedLearning = Omit<AppliedLearning, "before" | "after"> & {
  before?: ReportedScreenshot
  after?: ReportedScreenshot
}

export type ReportedScreenshot = { sha256: string; route: string; consentGrantId?: string }
