import { createHash } from "node:crypto"
import { mkdir, realpath, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { parseArgs } from "node:util"

import { count, credits, duration, list } from "../format/index.ts"
import { readGit, runGit, treePaths } from "../git/index.ts"
import { runPool } from "../pool/index.ts"
import { readGuides, type Guides } from "../read-instructions/index.ts"
import { renderArtifact, type ReviewerResult, type ReviewRecord } from "../render-artifact/index.ts"
import { retryBlankReplies } from "../retry-blank-reply/index.ts"
import { loadReviewConfig, renderPrompt, type ReviewSettings } from "../review-config/index.ts"
import { reviewDiff } from "../review-diff/index.ts"
import { makeSnapshot } from "../review-snapshot/index.ts"
import {
  copilotToken,
  emptyUsage,
  runReview,
  runtimeVersion,
  type ReviewRequest,
  type ReviewRun,
} from "../run-review/index.ts"
import { screenLogLine } from "../screen-secrets/index.ts"
import { summarizeReview, type ReviewerRun } from "../summarize-review/index.ts"

const packageRoot = join(import.meta.dirname, "../..")

// The checkout this package runs from. In GitHub Actions it's the default branch, so a pull
// request can't change the guidance its own review follows.
const trustedCheckout = join(packageRoot, "../..")

const diffArgs = [
  "diff",
  "--binary",
  "--no-color",
  "--no-renames",
  "--no-ext-diff",
  "--src-prefix=a/",
  "--dst-prefix=b/",
]

// The files that decide what a review finds. Tests and the modules that only pick, present and
// publish reviews don't, so changing them keeps the reviewer version.
const reviewerFiles = [
  "reviewers",
  "src",
  "package-lock.json",
  ":(exclude,glob)src/**/*.test.ts",
  ":(exclude)src/resolve-pull-request",
  ":(exclude)src/render-artifact",
  ":(exclude)src/screen-secrets",
  ":(exclude)src/publish-review",
]

// The last commit that changed the reviewers, so reviews from different versions can be told apart.
export async function reviewerVersion(directory = packageRoot) {
  const shallow = await readGit(directory, ["rev-parse", "--is-shallow-repository"])
  if (shallow.trim() === "true") {
    throw new Error(
      `The reviewer version needs the full Git history of ${directory}, but it's a shallow clone. Fetch it with fetch-depth 0.`,
    )
  }
  const commit = (
    await readGit(directory, ["log", "-1", "--format=%H", "--", ...reviewerFiles])
  ).trim()
  if (!commit) return "uncommitted"
  const changes = await readGit(directory, ["status", "--porcelain", "--", ...reviewerFiles])
  return changes.trim() ? `${commit}+changes` : commit
}

// The commit the guides came from, when their folder is the top of a Git checkout, marked when
// any guide differs from it, including untracked, ignored and deleted ones.
async function guidesCommit(folder: string, paths: string[]) {
  const top = await runGit(folder, ["rev-parse", "--show-toplevel"])
  if (top.code !== 0) return undefined
  const topFolder = Buffer.from(top.stdout, "latin1").toString("utf8").replace(/\n$/, "")
  const [found, expected] = await Promise.all([
    realpath(topFolder).catch(() => undefined),
    realpath(folder),
  ])
  if (found !== expected) return undefined
  const head = await runGit(folder, ["rev-parse", "--verify", "--quiet", "HEAD"])
  const commit = head.stdout.trim()
  if (head.code !== 0 || !commit) return undefined
  if (paths.length === 0) return commit
  const args = ["--literal-pathspecs", "status", "--porcelain", "--ignored", "--", ...paths]
  return (await readGit(folder, args)).trim() ? `${commit}+changes` : commit
}

// Identifies the guides a review followed, so reviews that followed different guides can be told
// apart.
async function recordGuides(folder: string, { files, absent }: Guides) {
  const paths = files.map(({ path }) => path)
  const sha256 = createHash("sha256")
    .update(JSON.stringify(files.map(({ path, text }) => [path, text])))
    .digest("hex")
  const commit = await guidesCommit(folder, [...paths, ...absent])
  return { ...(commit ? { commit } : {}), files: paths, sha256 }
}

async function resolveCommit(repository: string, ref: string) {
  if (ref.startsWith("-")) throw new Error(`${ref} isn't a commit.`)
  const result = await runGit(repository, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`])
  const sha = result.stdout.trim()
  if (result.code !== 0 || !sha) throw new Error(`${ref} isn't a commit in ${repository}.`)
  return sha
}

// A reviewer that couldn't run, such as when its snapshot fails, so the others' findings still count.
const failedRun = (error: unknown): ReviewRun => ({
  ok: false,
  timedOut: false,
  error: error instanceof Error ? error.message : String(error),
  durationMs: 0,
  root: "",
  usage: emptyUsage(),
  toolCalls: {},
  rejected: [],
})

function reviewerResult({ reviewer, run }: ReviewerRun): ReviewerResult {
  return {
    name: reviewer,
    reviewed: run.output !== undefined,
    ...(run.error ? { error: run.error } : {}),
    timedOut: run.timedOut,
    durationMs: Math.round(run.durationMs),
    usage: run.usage,
    toolCalls: run.toolCalls,
    rejected: run.rejected,
    blankReplies: run.blankReplies ?? 0,
    ...(run.output
      ? {
          verdict: {
            correctness: run.output.overall_correctness,
            explanation: run.output.overall_explanation,
            confidence: run.output.overall_confidence_score,
          },
        }
      : {}),
  }
}

export interface PullRequestReviewOptions {
  // The Git repository that holds both commits. Reviewers read only the head's files.
  repository: string
  // Where the change starts, such as the merge base with the default branch.
  base: string
  head: string
  // Gets review.md, review.json and the session transcripts.
  output: string
  // The folder to read guides from, such as a checkout of main. Defaults to the checkout this
  // package runs from.
  guides?: string
  // owner/name of the repository on GitHub.
  repositoryName?: string
  pullRequest?: number
  run?: ReviewRecord["run"]
  settings?: ReviewSettings
  gitHubToken?: string
  reviewerVersion?: string
  review?: (request: ReviewRequest) => Promise<ReviewRun>
  log?: (message: string) => void
}

// Reviews the change from base to head with the reviewer panel, and writes the artifact.
export async function reviewPullRequest(options: PullRequestReviewOptions): Promise<ReviewRecord> {
  const started = performance.now()
  const { repository, output } = options
  // Messages can quote the change's file names and the reviewers' replies.
  const write = options.log ?? ((message: string) => console.log(`[review] ${message}`))
  const log = (message: string) => write(screenLogLine(message))
  const review = options.review ?? runReview
  const settings = options.settings ?? (await loadReviewConfig())
  const version = options.reviewerVersion ?? (await reviewerVersion())
  const runtime = await runtimeVersion()
  const base = await resolveCommit(repository, options.base)
  const head = await resolveCommit(repository, options.head)
  const paths = await treePaths(repository, head)
  const patch = await readGit(repository, [...diffArgs, base, head])
  const shown = reviewDiff(patch, { hasFile: (path) => paths.has(path) })
  const range = `${base.slice(0, 10)} to ${head.slice(0, 10)}`
  const reviewers = settings.panel.map((name) =>
    settings.reviewers.find((reviewer) => reviewer.name === name)!,
  )
  const runs: ReviewerRun[] = []
  let guides: ReviewRecord["guides"]
  if (shown.files.length === 0) {
    const touched = shown.skipped.length > 0 ? "only binary or generated files" : "no files"
    log(`Nothing to review from ${range}: it touches ${touched}.`)
  } else {
    const names = reviewers.map(({ name }) => name)
    log(`Reviewing ${count(shown.files.length, "file")} from ${range}, with ${list(names)}.`)
    if (shown.skipped.length > 0) {
      log(`Leaves out binary and generated files: ${shown.skipped.join(", ")}.`)
    }
    const folder = options.guides ?? trustedCheckout
    const trusted = await readGuides(
      folder,
      shown.files.map(({ path }) => path),
    )
    guides = await recordGuides(folder, trusted)
    const gitHubToken = options.gitHubToken ?? (await copilotToken())
    const lanes = Array.from(
      { length: Math.min(settings.concurrency, reviewers.length) },
      (_, lane) => lane,
    )
    await runPool(lanes, reviewers, async (_lane, reviewer) => {
      const reviewOnce = async (attempt: number) => {
        const snapshot = await makeSnapshot(head, [], repository, trusted)
        try {
          return await review({
            root: snapshot.root,
            scratch: snapshot.scratch,
            model: settings.model,
            ...(settings.reasoningEffort ? { reasoningEffort: settings.reasoningEffort } : {}),
            ...(settings.removeSections ? { removeSections: settings.removeSections } : {}),
            method: reviewer.method,
            instructions: trusted.instructions,
            prompt: renderPrompt(settings.prompt, {
              root: snapshot.root,
              skipped: shown.skipped,
              diff: shown.diff,
            }),
            timeoutMs: settings.timeoutMs,
            gitHubToken,
            transcript: join(output, "transcripts", `${reviewer.name}-${attempt}.jsonl`),
          })
        } finally {
          await snapshot.remove().catch((error: Error) => {
            log(`Couldn't remove ${reviewer.name}'s review snapshot. ${error.message}`)
          })
        }
      }
      let attempt = 0
      const run = await retryBlankReplies(() => reviewOnce(++attempt).catch(failedRun))
      runs.push({ reviewer: reviewer.name, run })
      const outcome = run.output ? count(run.output.findings.length, "finding") : "no review"
      log(
        `${reviewer.name}: ${outcome}, ${credits(run.usage.nanoAiu)}, ${duration(run.durationMs)}`,
      )
    })
    runs.sort((a, b) => names.indexOf(a.reviewer) - names.indexOf(b.reviewer))
  }
  const summary = summarizeReview(runs, shown.files)
  const record: ReviewRecord = {
    version: 1,
    ...(options.repositoryName ? { repository: options.repositoryName } : {}),
    ...(options.pullRequest ? { pullRequest: options.pullRequest } : {}),
    head,
    base,
    reviewerVersion: version,
    model: settings.model,
    ...(settings.reasoningEffort ? { reasoningEffort: settings.reasoningEffort } : {}),
    runtime,
    ...(guides ? { guides } : {}),
    reviewedAt: new Date().toISOString(),
    durationMs: Math.round(performance.now() - started),
    nanoAiu: runs.reduce((sum, { run }) => sum + run.usage.nanoAiu, 0),
    complete: summary.failed.length === 0,
    ...(options.run ? { run: options.run } : {}),
    skipped: shown.skipped,
    shownFiles: shown.files,
    reviewers: runs.map(reviewerResult),
    findings: [...summary.worthALook, ...summary.minor],
  }
  await mkdir(output, { recursive: true })
  await writeFile(join(output, "review.json"), `${JSON.stringify(record, null, 2)}\n`)
  await writeFile(join(output, "review.md"), renderArtifact(record))
  for (const { reviewer, error } of summary.failed) {
    log(`No review from ${reviewer}, so this review isn't complete. ${error}`)
  }
  log(
    `${credits(record.nanoAiu)} in ${duration(record.durationMs)}. Wrote ${join(output, "review.md")}.`,
  )
  return record
}

const usage = `Reviews a change with Replica's AI reviewers, and writes review.md, review.json and the session transcripts.

  node packages/review/src/review-pull-request/index.ts --base <commit> --head <commit> --output <folder> [options]

Options:
  --repository <path>       The Git repository that holds both commits. Defaults to the current folder.
  --base <commit>           Where the change starts, such as its merge base with main.
  --head <commit>           The change's last commit.
  --output <folder>         Where to write the review.
  --guides <folder>         The folder to read guides from, such as a checkout of main. Defaults to the checkout this command runs from.
  --pull-request <number>   The pull request the change belongs to.`

function fail(message: string): never {
  console.error(`[review] ${message}`)
  process.exit(1)
}

// The GitHub Actions run, when there is one.
function actionsRun(): ReviewRecord["run"] {
  const { GITHUB_RUN_ID: id, GITHUB_RUN_ATTEMPT: attempt } = process.env
  const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repository } = process.env
  if (!id || !attempt || !server || !repository) return undefined
  return {
    id: Number(id),
    attempt: Number(attempt),
    url: `${server}/${repository}/actions/runs/${id}`,
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      repository: { type: "string", default: "." },
      base: { type: "string" },
      head: { type: "string" },
      output: { type: "string" },
      guides: { type: "string" },
      "pull-request": { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  })
  if (values.help) {
    console.log(usage)
    return
  }
  if (!values.base || !values.head || !values.output) {
    fail(`Pass --base, --head and --output.\n\n${usage}`)
  }
  const pullRequest = values["pull-request"]
  if (pullRequest !== undefined && !/^[1-9]\d*$/.test(pullRequest)) {
    fail(`--pull-request must be a pull request number, not ${pullRequest}.`)
  }
  const run = actionsRun()
  const repositoryName = process.env.GITHUB_REPOSITORY
  await reviewPullRequest({
    repository: resolve(values.repository),
    base: values.base,
    head: values.head,
    output: resolve(values.output),
    ...(values.guides ? { guides: resolve(values.guides) } : {}),
    ...(repositoryName ? { repositoryName } : {}),
    ...(pullRequest ? { pullRequest: Number(pullRequest) } : {}),
    ...(run ? { run } : {}),
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main().catch((error: Error) => fail(screenLogLine(error.message)))
}
