/** One day in the activity grid. Past days without a run use the "none" state. */
export interface LearningActivityDay {
  date: string
  runState: "none" | "succeeded" | "failed"
  startedAt: string | null
  startedBy: string | null
  commentsAnalyzed: number
  commentsTagged: number
  suggestions: number
}
