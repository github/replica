/** One day in the activity grid. Past days without a run use the "none" state. */
export type LearningActivityDay = {
  date: string
  commentsAnalyzed: number
  commentsTagged: number
  suggestions: number
} & (
  | { runState: "aggregate"; runs: number; startedAt: null; startedBy: null }
  | {
      runState: "none" | "succeeded" | "failed"
      runs?: number
      startedAt: string | null
      startedBy: string | null
    }
)
