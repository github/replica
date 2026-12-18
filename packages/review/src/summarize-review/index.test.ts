import { describe, expect, it } from "vitest"

import type { Finding } from "../review-output/index.ts"
import type { ReviewRun } from "../run-review/index.ts"
import { summarizeReview } from "./index.ts"

const root = "/tmp/review/repository"
const usage = {
  calls: 1,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  nanoAiu: 0,
}
const run = { timedOut: false, durationMs: 1, root, usage, toolCalls: {}, rejected: [] }

const finding = (priority: number, file: string, start = 3): Finding => ({
  title: `P${priority} in ${file}`,
  body: "Why it matters.",
  confidence_score: 0.8,
  priority,
  code_location: { absolute_file_path: file, line_range: { start, end: start + 1 } },
})
const reviewed = (...findings: Finding[]): ReviewRun => ({
  ...run,
  ok: true,
  output: {
    findings,
    overall_correctness: "patch is incorrect",
    overall_explanation: "The change breaks the total.",
    overall_confidence_score: 0.5,
  },
})

describe("summarizeReview", () => {
  it("asks for a look at priorities 0 to 2, lists priority 3 as minor, and names files from the snapshot root", () => {
    const outside = `${root}-other/hub/c.ts`

    const review = summarizeReview([
      {
        reviewer: "replica",
        run: reviewed(finding(3, `${root}/hub/a.ts`), finding(2, `${root}/hub/b.ts`)),
      },
      { reviewer: "codex", run: reviewed(finding(0, outside, 7), finding(2, `${root}/hub/a.ts`)) },
    ])

    expect(review.worthALook.map(({ path, priority }) => ({ path, priority }))).toEqual([
      { path: outside, priority: 0 },
      { path: "hub/a.ts", priority: 2 },
      { path: "hub/b.ts", priority: 2 },
    ])
    expect(review.worthALook[0]).toEqual({
      reviewer: "codex",
      priority: 0,
      confidence: 0.8,
      path: outside,
      start: 7,
      end: 8,
      title: `P0 in ${outside}`,
      body: "Why it matters.",
    })
    expect(review.minor.map(({ path, reviewer }) => ({ path, reviewer }))).toEqual([
      { path: "hub/a.ts", reviewer: "replica" },
    ])
    expect(review.failed).toEqual([])
  })

  it("lists reviewers that returned no review with their error, and keeps the others' findings", () => {
    const review = summarizeReview([
      { reviewer: "replica", run: reviewed(finding(1, `${root}/hub/a.ts`)) },
      {
        reviewer: "codex",
        run: { ...run, ok: false, timedOut: true, error: "Timeout after 1000ms" },
      },
      {
        reviewer: "pstack",
        run: {
          ...run,
          ok: false,
          blank: true,
          blankReplies: 2,
          error: "The review reply is blank: it has no real explanation",
        },
      },
    ])

    expect(review.worthALook.map(({ reviewer, path }) => ({ reviewer, path }))).toEqual([
      { reviewer: "replica", path: "hub/a.ts" },
    ])
    expect(review.failed.map(({ reviewer }) => reviewer)).toEqual(["codex", "pstack"])
    expect(review.failed[0]?.error).toContain("Timeout after 1000ms")
    expect(review.failed[1]?.error).toContain("The review reply is blank")
    expect(review.failed[1]?.error).toMatch(/2 blank replies/)
  })
})
