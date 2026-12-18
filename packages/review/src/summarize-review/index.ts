import { isAbsolute, relative, resolve, sep } from "node:path"

import { count } from "../format/index.ts"
import type { ShownFile } from "../review-diff/index.ts"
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
  // Relative to the repository root, with forward slashes, unless it's outside the repository.
  path: string
  start: number
  end: number
  title: string
  body: string
  // Set when the finding points at lines the diff doesn't show, or at a file outside the
  // repository the reviewer read.
  outside?: "diff" | "repository"
}

export interface ChangeReview {
  // Findings the author should look at before moving on.
  worthALook: ChangeFinding[]
  minor: ChangeFinding[]
  // Reviewers that returned no review.
  failed: { reviewer: string; error: string }[]
}

// A reviewer's file path relative to the repository it read, or undefined when it's outside it.
function repositoryPath(root: string, file: string) {
  if (!root) return undefined
  const path = relative(root, resolve(root, file))
  if (!path || path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path)) return undefined
  return path.split(sep).join("/")
}

function isShown(files: ShownFile[], path: string, start: number, end: number) {
  const [low, high] = [Math.min(start, end), Math.max(start, end)]
  return files.some(
    (file) =>
      file.path === path && file.hunks.some((hunk) => hunk.start <= high && low <= hunk.end),
  )
}

// Collects every reviewer's findings, most urgent first. With the files the diff showed, it also
// marks findings that point at lines the diff doesn't show.
export function summarizeReview(runs: ReviewerRun[], shownFiles?: ShownFile[]): ChangeReview {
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
      const path = repositoryPath(run.root, file)
      const { start, end } = location.line_range
      const outside =
        path === undefined
          ? "repository"
          : shownFiles && !isShown(shownFiles, path, start, end)
            ? "diff"
            : undefined
      findings.push({
        reviewer,
        priority,
        confidence,
        path: path ?? file,
        start,
        end,
        title,
        body,
        ...(outside ? { outside } : {}),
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
