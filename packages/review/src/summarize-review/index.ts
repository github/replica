import { sep } from "node:path"

import { count } from "../format/index.ts"
import { headlineCut } from "../review-output/index.ts"
import type { ReviewRun } from "../run-review/index.ts"

export interface ReviewerRun {
  reviewer: string
  run: ReviewRun
}

export interface ChangeFinding {
  reviewer: string
  priority: number
  // The reviewer's own confidence, from 0 to 1.
  confidence: number
  // Relative to the repository root.
  path: string
  start: number
  end: number
  title: string
  body: string
}

export interface ChangeReview {
  // Findings the author should look at before moving on.
  worthALook: ChangeFinding[]
  minor: ChangeFinding[]
  // Reviewers that returned no review.
  failed: { reviewer: string; error: string }[]
}

export function summarizeReview(runs: ReviewerRun[]): ChangeReview {
  const findings: ChangeFinding[] = []
  const failed: ChangeReview["failed"] = []
  for (const { reviewer, run } of runs) {
    if (!run.output) {
      const retried = run.blankReplies
        ? ` It was tried again after ${count(run.blankReplies, "blank reply", "blank replies")}.`
        : ""
      failed.push({ reviewer, error: `${run.error ?? "It didn't reply."}${retried}` })
      continue
    }
    for (const finding of run.output.findings) {
      const {
        priority,
        title,
        body,
        confidence_score: confidence,
        code_location: location,
      } = finding
      const file = location.absolute_file_path
      findings.push({
        reviewer,
        priority,
        confidence,
        path: file.startsWith(run.root + sep) ? file.slice(run.root.length + 1) : file,
        start: location.line_range.start,
        end: location.line_range.end,
        title,
        body,
      })
    }
  }
  findings.sort(
    (a, b) => a.priority - b.priority || a.path.localeCompare(b.path) || a.start - b.start,
  )
  return {
    worthALook: findings.filter(({ priority }) => priority <= headlineCut),
    minor: findings.filter(({ priority }) => priority > headlineCut),
    failed,
  }
}
