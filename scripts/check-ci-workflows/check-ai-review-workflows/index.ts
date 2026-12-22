import assert from "node:assert/strict"

import type { Job, Step, Workflow } from "../types.ts"

const pinned = /@[a-f0-9]{40}(?:\s|$)/
const token = /secrets\.|github\.token/g
const defaultBranch = "${{ github.event.repository.default_branch }}"
const workflowToken = "${{ secrets.GITHUB_TOKEN }}"
// Base branch changes request a review, but title and description edits don't.
const requestCondition = "github.event.action != 'edited' || github.event.changes.base != null"
// Where a shell command can start: a line, a separator or a keyword such as `then`.
const commandStart = String.raw`(?:^|[;&|(])\s*(?:(?:if|then|else|elif|do|while|until|!)\s+)*`
// A fetched or downloaded path in command position, or right after an interpreter and its options.
const runsTemporaryFile = new RegExp(
  commandStart +
    String.raw`(?:(?:node|npm|npx|bash|sh|source|\.)(?:\s+-\S+)*\s+)?"?\$RUNNER_TEMP\/(?:pull-request|ai-review)`,
  "m",
)
// A command that moves a step out of the trusted checkout.
const changesFolder = new RegExp(String.raw`${commandStart}(?:cd|pushd)\b`, "m")

// Writes the runner's temporary folder one way, so the checks see every spelling of it.
const sameTemporaryFolder = (run: string) =>
  run
    .replace(/\$\{RUNNER_TEMP\}|\$\{\{\s*runner\.temp\s*\}\}/gi, () => "$RUNNER_TEMP")
    .replace(/"\$RUNNER_TEMP"(?=\/)/g, () => "$RUNNER_TEMP")

function steps(job: Job | undefined): Step[] {
  return job?.steps ?? []
}

function onlyStep(job: Job, message: string, match: (run: string) => boolean): Step {
  const found = steps(job).filter((step) => step.run && match(step.run))
  assert.equal(found.length, 1, message)
  return found[0]
}

/** Checks that the AI review stays advisory and that pull request code never reaches a token. */
export function checkAiReviewWorkflows(request: Workflow, review: Workflow): void {
  assert.deepEqual(
    request.on,
    {
      pull_request: {
        types: ["opened", "reopened", "synchronize", "ready_for_review", "edited"],
      },
    },
    "The AI review request must run only for pull request updates",
  )
  assert.deepEqual(request.permissions, {}, "The AI review request must have no permissions")
  for (const [id, job] of Object.entries(request.jobs)) {
    assert(!job.permissions, `AI review request/${id}: jobs must keep no permissions`)
    assert.equal(
      job.if,
      requestCondition,
      `AI review request/${id}: only base branch changes may request a review when a pull request is edited`,
    )
    assert(
      steps(job).every((step) => step.run && !step.uses),
      `AI review request/${id}: only request the review`,
    )
  }
  assert(!JSON.stringify(request).match(token), "The AI review request must not read a token")

  assert.deepEqual(
    review.on,
    { workflow_run: { workflows: [request.name], types: ["completed"] } },
    "The AI review must start only from the AI review request",
  )
  assert.deepEqual(review.permissions, {}, "The AI review must deny permissions by default")
  assert.deepEqual(Object.keys(review.jobs).sort(), ["publish", "resolve", "review"])
  const { resolve, review: reviewer, publish } = review.jobs
  assert(
    !review.concurrency && !resolve.concurrency,
    "The AI review must cancel an older review only after finding the pull request's current head",
  )

  assert(
    resolve.if?.includes("github.event.workflow_run.event == 'pull_request'") &&
      resolve.if.includes("github.event.workflow_run.conclusion == 'success'") &&
      resolve.if.includes(
        "github.event.workflow_run.head_repository.full_name == github.repository",
      ),
    "The AI review must skip forks, other events and skipped requests before resolving the pull request",
  )
  assert.equal(
    resolve.outputs?.base_ref,
    "${{ steps.resolve.outputs.base_ref }}",
    "The AI review must pass on the base branch it resolved",
  )
  assert.deepEqual(resolve.permissions, { contents: "read", "pull-requests": "read" })
  const resolveStep = onlyStep(
    resolve,
    "The AI review must resolve the pull request with trusted code",
    (run) => run === "node packages/review/src/resolve-pull-request/index.ts",
  )

  assert.equal(reviewer.needs, "resolve")
  assert.equal(reviewer.if, "needs.resolve.outputs.should_review == 'true'")
  assert(
    reviewer.concurrency?.group?.includes("needs.resolve.outputs.pull_request_number") &&
      reviewer.concurrency["cancel-in-progress"] === true,
    "A newer push must replace the review of an older commit",
  )
  assert.deepEqual(
    reviewer.permissions,
    { contents: "read", "copilot-requests": "write" },
    "Only the review job may call Copilot, and it may write nothing",
  )
  const fetchStep = onlyStep(
    reviewer,
    "The review must fetch the pull request's commits into a separate repository",
    (run) => run.startsWith('git init --quiet "$RUNNER_TEMP/pull-request"'),
  )
  const reviewStep = onlyStep(
    reviewer,
    "The review must run the trusted reviewers on the fetched commits",
    (run) =>
      run.startsWith("node packages/review/src/review-pull-request/index.ts") &&
      run.includes('--repository "$RUNNER_TEMP/pull-request"'),
  )
  const upload = steps(reviewer).find((step) => step.uses?.startsWith("actions/upload-artifact@"))
  assert.equal(upload?.with?.["retention-days"], 90, "Keep transcripts for later collection")

  assert.deepEqual(publish.needs, ["resolve", "review"])
  assert.equal(publish.if, "needs.review.outputs.reviewed == 'true'")
  assert.deepEqual(
    publish.permissions,
    { contents: "read", "pull-requests": "write" },
    "Only the publish job may write, and it may not call Copilot",
  )
  const install = onlyStep(
    publish,
    "The AI review must install the PR Artifact extension once",
    (run) => run.startsWith("gh extension install github/gh-pr-artifact"),
  )
  assert(
    install.run?.match(/--pin v\d+\.\d+\.\d+\b/) &&
      install.run.match(/\b[a-f0-9]{64}\b/) &&
      install.run.includes("sha256sum --check"),
    "The AI review must install a tagged PR Artifact extension and verify its binary digest",
  )
  const publishStep = onlyStep(
    publish,
    "The AI review must publish only for the reviewed pull request, head and base branch",
    (run) =>
      run ===
      'node packages/review/src/publish-review/index.ts "$PR_NUMBER" "$RUNNER_TEMP/ai-review" "$HEAD_SHA" "$BASE_REF"',
  )
  assert.equal(
    publish.env?.BASE_REF,
    "${{ needs.resolve.outputs.base_ref }}",
    "The AI review must publish only to the base branch it reviewed",
  )

  // Only the fetch and review commands may name the pull request's folder. A mention anywhere
  // else, such as in another command, an input, an environment or a default, could reach its files.
  const reviewers = new Set<Step>([fetchStep, reviewStep])
  const outsideReviewers = JSON.stringify(review, (_key, value) =>
    reviewers.has(value) ? { ...value, run: undefined } : value,
  )
  assert(
    !/(?<![\w-])pull-request(?![\w-])/.test(outsideReviewers),
    "AI review: only the reviewers may read the pull request's files",
  )
  assert(
    !JSON.stringify(review).includes('"working-directory"'),
    "AI review: run every step from the trusted checkout",
  )

  for (const [id, job] of Object.entries(review.jobs)) {
    for (const step of steps(job)) {
      const run = step.run && sameTemporaryFolder(step.run)
      assert(
        !step.uses || step.uses.startsWith("./") || pinned.test(step.uses),
        `AI review/${id}: actions must use immutable commit SHAs`,
      )
      if (step.uses?.startsWith("actions/checkout@")) {
        assert.equal(step.with?.ref, defaultBranch, `AI review/${id}: check out trusted code`)
        assert.equal(step.with?.["persist-credentials"], false)
      }
      assert(
        !run?.match(/\bgit\b[^\n]*\b(?:checkout|switch|worktree|restore)\b/),
        `AI review/${id}: never check out the pull request`,
      )
      assert(
        !run?.match(changesFolder),
        `AI review/${id}: run every step from the trusted checkout`,
      )
      assert(
        !run?.match(runsTemporaryFile),
        `AI review/${id}: never run fetched or downloaded files`,
      )
    }
  }
  assert.equal(
    JSON.stringify(review).match(token)?.length,
    3,
    "The AI review must pass a token only to the resolve, review and publish steps",
  )
  assert.deepEqual(resolveStep.env, { GH_TOKEN: workflowToken })
  assert.deepEqual(
    reviewStep.env,
    { REVIEW_GITHUB_TOKEN: workflowToken },
    "The reviewers must receive the workflow token explicitly",
  )
  assert.deepEqual(publishStep.env, { GH_TOKEN: workflowToken })
}
