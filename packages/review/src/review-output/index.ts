export interface Finding {
  title: string
  body: string
  confidence_score: number
  priority: number
  code_location: {
    absolute_file_path: string
    line_range: { start: number; end: number }
  }
}

export interface ReviewOutput {
  findings: Finding[]
  overall_correctness: string
  overall_explanation: string
  overall_confidence_score: number
}

// The reply format every reviewer must use, from the Codex review rubric.
export const reviewSchema = {
  type: "object",
  additionalProperties: false,
  required: ["findings", "overall_correctness", "overall_explanation", "overall_confidence_score"],
  properties: {
    findings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "body", "confidence_score", "priority", "code_location"],
        properties: {
          title: { type: "string" },
          body: { type: "string" },
          confidence_score: { type: "number" },
          priority: { type: "integer" },
          code_location: {
            type: "object",
            additionalProperties: false,
            required: ["absolute_file_path", "line_range"],
            properties: {
              absolute_file_path: { type: "string" },
              line_range: {
                type: "object",
                additionalProperties: false,
                required: ["start", "end"],
                properties: { start: { type: "integer" }, end: { type: "integer" } },
              },
            },
          },
        },
      },
    },
    overall_correctness: { type: "string", enum: ["patch is correct", "patch is incorrect"] },
    overall_explanation: { type: "string" },
    overall_confidence_score: { type: "number" },
  },
}

// Findings at this priority or more urgent are worth a look before moving on.
export const headlineCut = 2

function fail(message: string): never {
  throw new Error(`The review reply ${message}`)
}

// The model sometimes fills the reply format with placeholders, such as an empty
// or "x" title, instead of a review. A fresh session usually reviews properly.
export class BlankReplyError extends Error {}

const hasWord = (text: string) => /\p{L}{2,}/u.test(text)

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
const isLine = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0

function parseFinding(value: unknown, index: number): Finding {
  const where = `finding ${index + 1}`
  if (!isObject(value)) fail(`has a ${where} that isn't an object`)
  const { title, body, confidence_score: confidence, priority, code_location: location } = value
  if (typeof title !== "string") fail(`has no title for ${where}`)
  if (!hasWord(title)) {
    throw new BlankReplyError(`The review reply is blank: ${where} has no real title`)
  }
  if (typeof priority !== "number" || !Number.isInteger(priority) || priority < 0 || priority > 3) {
    fail(`gives ${where} a priority that isn't a whole number from 0 to 3`)
  }
  if (!isObject(location)) fail(`has no code location for ${where}`)
  const { absolute_file_path: path, line_range: range } = location
  if (typeof path !== "string" || path === "") fail(`has no file path for ${where}`)
  if (!isObject(range)) fail(`has no line range for ${where}`)
  const { start, end } = range
  if (!isLine(start) || !isLine(end)) fail(`gives ${where} lines that aren't whole numbers from 0`)
  return {
    title,
    body: typeof body === "string" ? body : "",
    confidence_score: typeof confidence === "number" ? confidence : 0,
    priority,
    code_location: {
      absolute_file_path: path,
      line_range: { start: Math.min(start, end), end: Math.max(start, end) },
    },
  }
}

// Models sometimes wrap JSON replies in a Markdown fence.
export function unfence(text: string) {
  const trimmed = text.trim()
  return trimmed.match(/^```(?:json)?\s*\n([\s\S]*?)\n?```$/)?.[1] ?? trimmed
}

export function parseReviewOutput(text: string): ReviewOutput {
  const json = unfence(text)
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    // The parser's message quotes the reply, which stays out of errors.
    fail("isn't JSON")
  }
  if (!isObject(value)) fail("isn't a JSON object")
  const { findings, overall_correctness: correctness, overall_explanation: explanation } = value
  const { overall_confidence_score: confidence } = value
  if (!Array.isArray(findings)) fail("has no findings list")
  if (
    typeof correctness !== "string" ||
    typeof explanation !== "string" ||
    typeof confidence !== "number"
  ) {
    fail("is missing its overall verdict")
  }
  if (!hasWord(explanation)) {
    throw new BlankReplyError("The review reply is blank: it has no real explanation")
  }
  return {
    findings: findings.map(parseFinding),
    overall_correctness: correctness,
    overall_explanation: explanation,
    overall_confidence_score: confidence,
  }
}
