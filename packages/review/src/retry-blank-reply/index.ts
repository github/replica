import type { ReviewRun, ReviewUsage } from "../run-review/index.ts"

// Fresh sessions to try after a blank reply before the review fails.
export const blankReplyRetries = 2

const addUsage = (a: ReviewUsage, b: ReviewUsage): ReviewUsage => ({
  calls: a.calls + b.calls,
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
  cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  nanoAiu: a.nanoAiu + b.nanoAiu,
})

// Runs a review again while its reply is blank. The result is the last reply
// with every attempt's cost, time, tool use and refused requests, so a review's
// totals show what it took to get.
export async function retryBlankReplies(attempt: () => Promise<ReviewRun>): Promise<ReviewRun> {
  let run = await attempt()
  for (let retry = 0; run.blank && retry < blankReplyRetries; retry++) {
    const next = await attempt()
    const toolCalls = { ...run.toolCalls }
    for (const [tool, calls] of Object.entries(next.toolCalls)) {
      toolCalls[tool] = (toolCalls[tool] ?? 0) + calls
    }
    run = {
      ...next,
      durationMs: run.durationMs + next.durationMs,
      usage: addUsage(run.usage, next.usage),
      toolCalls,
      rejected: [...run.rejected, ...next.rejected],
      blankReplies: (run.blankReplies ?? 0) + 1,
    }
  }
  return run
}
