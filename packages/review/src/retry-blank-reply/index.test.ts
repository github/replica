import { describe, expect, it } from "vitest"

import type { ReviewRun } from "../run-review/index.ts"
import { retryBlankReplies } from "./index.ts"

const usage = (nanoAiu: number) => ({
  calls: 1,
  inputTokens: 10,
  outputTokens: 1,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  nanoAiu,
})
const blank = (root: string): ReviewRun => ({
  ok: false,
  timedOut: false,
  blank: true,
  error: "The review reply is blank",
  durationMs: 1000,
  root,
  usage: usage(1e9),
  toolCalls: { view: 1 },
  rejected: [`read ${root}/../outside`],
})
const reviewed = (root: string): ReviewRun => ({
  ok: true,
  timedOut: false,
  durationMs: 3000,
  root,
  output: {
    findings: [],
    overall_correctness: "patch is correct",
    overall_explanation: "Fine.",
    overall_confidence_score: 1,
  },
  usage: usage(4e9),
  toolCalls: { view: 2, grep: 1 },
  rejected: [],
})
const attempts = (...runs: ReviewRun[]) => {
  let made = 0
  const attempt = async () => {
    const run = runs[made++]
    if (!run) throw new Error("Too many attempts.")
    return run
  }
  return { attempt, made: () => made }
}

describe("retryBlankReplies", () => {
  it("keeps the reply after a blank one, with both attempts' totals", async () => {
    const { attempt } = attempts(blank("/a"), reviewed("/b"))

    const run = await retryBlankReplies(attempt)

    expect(run).toMatchObject({ ok: true, root: "/b", blankReplies: 1, durationMs: 4000 })
    expect(run.usage).toEqual({
      calls: 2,
      inputTokens: 20,
      outputTokens: 2,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      nanoAiu: 5e9,
    })
    expect(run.toolCalls).toEqual({ view: 3, grep: 1 })
    expect(run.rejected).toEqual(["read /a/../outside"])
  })

  it("gives up after two retries and leaves other failures alone", async () => {
    const always = attempts(blank("/a"), blank("/b"), blank("/c"))

    const run = await retryBlankReplies(always.attempt)

    expect(always.made()).toBe(3)
    expect(run).toMatchObject({ blank: true, blankReplies: 2, durationMs: 3000 })
    expect(run.usage.nanoAiu).toBe(3e9)
    expect(run.rejected).toEqual(["read /a/../outside", "read /b/../outside", "read /c/../outside"])

    const timedOut = attempts({
      ok: false,
      timedOut: true,
      error: "Timeout after 600000ms",
      durationMs: 600_000,
      root: "/a",
      usage: usage(9e9),
      toolCalls: {},
      rejected: [],
    })
    expect((await retryBlankReplies(timedOut.attempt)).timedOut).toBe(true)
    expect(timedOut.made()).toBe(1)
  })
})
