import { count, credits, duration, list } from "../format/index.ts"
import type { ShownFile } from "../review-diff/index.ts"
import { headlineCut } from "../review-output/index.ts"
import type { ReviewUsage } from "../run-review/index.ts"
import type { ChangeFinding } from "../summarize-review/index.ts"

// Marks the review's data in the artifact. Readers take the last one, since findings come before it.
export const reviewDataMarker = "<!-- replica-ai-review-data -->"

export interface ReviewerResult {
  name: string
  // Whether the reviewer returned a review.
  reviewed: boolean
  error?: string
  timedOut: boolean
  durationMs: number
  usage: ReviewUsage
  toolCalls: Record<string, number>
  // Permission requests refused, such as reads outside the snapshot.
  rejected: string[]
  blankReplies: number
  verdict?: { correctness: string; explanation: string; confidence: number }
}

export interface ReviewRecord {
  version: 1
  // owner/name, when the review ran for a pull request.
  repository?: string
  pullRequest?: number
  head: string
  base: string
  // The last commit that changed the reviewers, so reviews can be compared across versions.
  reviewerVersion: string
  model: string
  reasoningEffort?: string
  // The Copilot SDK version, which pins the runtime it starts.
  runtime: string
  // The guides the reviewers followed: their paths, a hash of their paths and text, and the
  // commit they came from when known, marked +changes when they differ from it.
  guides?: { commit?: string; files: string[]; sha256: string }
  reviewedAt: string
  durationMs: number
  nanoAiu: number
  // Whether every reviewer returned a review.
  complete: boolean
  // The GitHub Actions run, which keeps the session transcripts.
  run?: { id: number; attempt: number; url: string }
  // Binary and generated files left out of the review.
  skipped: string[]
  shownFiles: ShownFile[]
  reviewers: ReviewerResult[]
  // Most urgent first.
  findings: ChangeFinding[]
}

const advice =
  "This review is advisory. It never approves, blocks or comments on the pull request, and a person still reviews the change. AI reviewers can be wrong, so check each finding before acting on it."

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim()

// A code span that survives backticks and line breaks in the text, such as a file path.
function code(text: string) {
  const flat = oneLine(text)
  const longest = Math.max(0, ...(flat.match(/`+/g) ?? []).map((run) => run.length))
  const ticks = "`".repeat(longest + 1)
  const pad = flat.startsWith("`") || flat.endsWith("`") ? " " : ""
  return `${ticks}${pad}${flat}${pad}${ticks}`
}

// A code block for text that mustn't render as Markdown, such as an error that quotes a reply.
function literal(text: string) {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  const ticks = "`".repeat(Math.max(3, longest + 1))
  return `${ticks}text\n${text.trim()}\n${ticks}`
}

const short = (sha: string) => sha.slice(0, 10)

// A body is the reviewer's Markdown. A code block it leaves open would swallow the rest of the artifact.
function closeCodeBlocks(body: string) {
  let open: string | undefined
  for (const line of body.split("\n")) {
    const fence = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1]
    if (!fence) continue
    if (open === undefined) open = fence
    else if (fence[0] === open[0] && fence.length >= open.length && line.trim() === fence) {
      open = undefined
    }
  }
  return open === undefined ? body : `${body}\n${open}`
}

function place({ path, start, end }: ChangeFinding) {
  return code(`${path}:${start === end ? start : `${start}-${end}`}`)
}

const outside = { diff: " · outside the diff", repository: " · outside the repository" }

function renderFinding(finding: ChangeFinding, heading: string) {
  const lines = [`#### ${heading}[P${finding.priority}] ${oneLine(finding.title)}`, ""]
  const mark = finding.outside ? outside[finding.outside] : ""
  lines.push(`${place(finding)} · ${finding.reviewer}${mark}`, "")
  const body = finding.body.trim()
  if (body) lines.push(closeCodeBlocks(body), "")
  return lines
}

function renderReviewer(reviewer: ReviewerResult, findings: ChangeFinding[]) {
  const outcome = reviewer.reviewed
    ? count(findings.filter((finding) => finding.reviewer === reviewer.name).length, "finding")
    : "no review"
  return `- ${reviewer.name}: ${outcome}, ${duration(reviewer.durationMs)}, ${credits(reviewer.usage.nanoAiu)}`
}

// JSON that can't end its code block or contain the marker. The escaped characters only occur in strings.
function encodeData(record: ReviewRecord) {
  return JSON.stringify(record, null, 2).replace(
    /[<>`]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  )
}

// Renders a review as a pull request artifact: a summary for people first, then the review's data.
export function renderArtifact(record: ReviewRecord) {
  const lines = ["## AI review", "", advice, ""]
  const range = `${code(short(record.base))} to ${code(short(record.head))}`
  if (record.shownFiles.length === 0) {
    const touched = record.skipped.length > 0 ? "only binary or generated files" : "no files"
    lines.push(`Nothing to review: the change from ${range} touches ${touched}.`, "")
  } else {
    const effort = record.reasoningEffort ? ` at ${record.reasoningEffort} reasoning effort` : ""
    const names = list(record.reviewers.map(({ name }) => name))
    lines.push(
      `Reviewed ${count(record.shownFiles.length, "file")} in the change from ${range} with the ${names} reviewers, using ${record.model}${effort}. The review took ${duration(record.durationMs)} and ${credits(record.nanoAiu)}.`,
      "",
    )
    if (record.run) {
      lines.push(`The [workflow run](${record.run.url}) keeps the session transcripts.`, "")
    }
    lines.push(...record.reviewers.map((reviewer) => renderReviewer(reviewer, record.findings)), "")
    for (const reviewer of record.reviewers.filter(({ reviewed }) => !reviewed)) {
      const retried = reviewer.blankReplies
        ? ` It was tried again after ${count(reviewer.blankReplies, "blank reply", "blank replies")}.`
        : ""
      lines.push(`No review from ${reviewer.name}, so this review isn't complete.${retried}`, "")
      lines.push(literal(reviewer.error ?? "It didn't reply."), "")
    }
  }
  if (record.skipped.length > 0) {
    lines.push(`Left out binary and generated files: ${record.skipped.map(code).join(", ")}.`, "")
  }
  if (record.reviewers.some(({ reviewed }) => reviewed)) {
    const worthALook = record.findings.filter(({ priority }) => priority <= headlineCut)
    const minor = record.findings.filter(({ priority }) => priority > headlineCut)
    if (worthALook.length > 0) {
      lines.push(`### Worth a look (${worthALook.length})`, "")
      worthALook.forEach((finding, index) =>
        lines.push(...renderFinding(finding, `${index + 1}. `)),
      )
    } else {
      const finished = record.complete ? "" : " from the reviews that finished"
      lines.push(`Nothing worth a look${finished}.`, "")
    }
    if (minor.length > 0) {
      lines.push(`<details><summary>Minor findings (${minor.length})</summary>`, "")
      for (const finding of minor) lines.push(...renderFinding(finding, ""))
      lines.push("</details>", "")
    }
  }
  lines.push("<details><summary>Review data</summary>", "", reviewDataMarker, "")
  lines.push("```json", encodeData(record), "```", "", "</details>", "")
  return lines.join("\n")
}
