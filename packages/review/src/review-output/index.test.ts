import { describe, expect, it } from "vitest"

import { BlankReplyError, parseReviewOutput, type ReviewOutput } from "./index.ts"

const root = "/private/tmp/review/repository"
const finding = (path: string, start: number, end = start, priority = 1) => ({
  title: `${path}:${start}`,
  body: "",
  confidence_score: 0.9,
  priority,
  code_location: { absolute_file_path: path, line_range: { start, end } },
})
const output = (...findings: ReturnType<typeof finding>[]): ReviewOutput => ({
  findings,
  overall_correctness: "patch is incorrect",
  overall_explanation: "The change breaks the total.",
  overall_confidence_score: 0.9,
})

function thrown(action: () => unknown) {
  try {
    action()
  } catch (error) {
    return error as Error
  }
  throw new Error("Expected the reply to be rejected.")
}

describe("parseReviewOutput", () => {
  it("reads a reply, allowing a fence, and rejects one that can't be placed", () => {
    const reply = output(finding(`${root}/hub/server/a.ts`, 9, 4))
    const fenced = `\`\`\`json\n${JSON.stringify(reply)}\n\`\`\``

    expect(parseReviewOutput(fenced).findings[0]?.code_location.line_range).toEqual({
      start: 4,
      end: 9,
    })
    const broken = (change: (value: Record<string, any>) => void) => {
      const value = structuredClone(reply) as Record<string, any>
      change(value)
      return JSON.stringify(value)
    }
    for (const text of [
      "Looks good to me.",
      "[]",
      broken((value) => delete value.findings),
      broken((value) => (value.findings[0].priority = 4)),
      broken((value) => (value.findings[0].priority = 1.5)),
      broken((value) => (value.findings[0].code_location.absolute_file_path = "")),
      broken((value) => (value.findings[0].code_location.line_range.start = -1)),
      broken((value) => delete value.overall_correctness),
    ]) {
      expect(() => parseReviewOutput(text), text).toThrow(/^The review reply /)
    }
  })

  it("tells a placeholder reply from one that only lacks a file path", () => {
    const placeholder = (title: string, explanation: string) =>
      JSON.stringify({
        findings: [{ ...finding("", 0), title, priority: 0, confidence_score: 0 }],
        overall_correctness: "patch is incorrect",
        overall_explanation: explanation,
        overall_confidence_score: 0,
      })

    for (const text of [
      placeholder("", ""),
      placeholder("x", "x"),
      placeholder("x", "The change breaks the total."),
      JSON.stringify({
        ...output(finding(`${root}/hub/server/a.ts`, 9)),
        overall_explanation: "x",
      }),
    ]) {
      expect(() => parseReviewOutput(text), text).toThrow(BlankReplyError)
    }
    const error = thrown(() =>
      parseReviewOutput(placeholder("Total is off by one", "The change breaks the total.")),
    )
    expect(error).not.toBeInstanceOf(BlankReplyError)
    expect(error.message).toMatch(/^The review reply .*file path/)
  })

  it("rejects a priority that isn't a number without repeating it", () => {
    const reply = output(finding(`${root}/hub/server/a.ts`, 9))
    const [first] = reply.findings
    const text = JSON.stringify({
      ...reply,
      findings: [{ ...first, priority: "Marker: PRIORITY" }],
    })

    const error = thrown(() => parseReviewOutput(text))

    expect(error.message).toMatch(/^The review reply .*priority/)
    expect(error.message).not.toContain("Marker")
  })
})
