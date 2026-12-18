import { appendFile, readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

import { list } from "../format/index.ts"

// During the pilot, only these people's pull requests get AI reviews. Rolling the reviews out to
// everyone removes this list and its check.
export const pilotAuthors = ["alliscode"]

// Copilot's coding agent opens and updates pull requests with these accounts.
const agentLogins = ["copilot", "copilot-swe-agent", "copilot-swe-agent[bot]"]

interface WorkflowRun {
  event: string
  path: string
  head_sha: string
  head_branch: string
  head_repository: { full_name: string } | null
  actor: { login: string }
  triggering_actor: { login: string } | null
}

interface PullRequest {
  number: number
  state: string
  draft: boolean
  user: { login: string } | null
  head: { sha: string; repo: { full_name: string } | null }
  base: { sha: string; ref: string; repo: { full_name: string } | null }
}

export interface ReviewTarget {
  shouldReview: boolean
  reason: string
  headSha: string
  pullRequestNumber?: number
  // Where the pull request's change starts: its merge base with the base branch.
  baseSha?: string
  // The branch the pull request targets, so publishing can tell whether it changed.
  baseRef?: string
}

function skipped(workflowRun: WorkflowRun, reason: string): ReviewTarget {
  return { shouldReview: false, reason, headSha: workflowRun.head_sha }
}

function isAgent(login: string | undefined) {
  return login !== undefined && agentLogins.includes(login.toLowerCase())
}

function unsupportedRunReason(workflowRun: WorkflowRun, repository: string) {
  if (workflowRun.event !== "pull_request") {
    return "The completed AI review request wasn't triggered by a pull request."
  }
  if (workflowRun.path.split("@", 1)[0] !== ".github/workflows/ai-review-request.yml") {
    return "The completed run didn't use the AI review request workflow."
  }
  if (workflowRun.head_repository?.full_name !== repository) {
    return "AI reviews don't run on pull requests from forks."
  }
  if (
    workflowRun.actor.login === "dependabot[bot]" ||
    workflowRun.head_branch.startsWith("dependabot/")
  ) {
    return "AI reviews don't run on Dependabot pull requests."
  }
  if (isAgent(workflowRun.actor.login) || isAgent(workflowRun.triggering_actor?.login)) {
    return "AI reviews don't run on changes from Copilot's coding agent."
  }
}

export function selectReviewTarget({
  workflowRun,
  repository,
  pullRequests,
}: {
  workflowRun: WorkflowRun
  repository: string
  pullRequests: PullRequest[]
}): ReviewTarget {
  const unsupported = unsupportedRunReason(workflowRun, repository)
  if (unsupported) return skipped(workflowRun, unsupported)
  const matching = pullRequests
    .filter(
      (pullRequest) =>
        pullRequest.state === "open" &&
        pullRequest.base.repo?.full_name === repository &&
        pullRequest.head.repo?.full_name === repository &&
        pullRequest.head.sha === workflowRun.head_sha,
    )
    .sort((left, right) => left.number - right.number)
  if (matching.length === 0) {
    return skipped(workflowRun, "No open pull request from this repository has this exact head.")
  }
  if (matching.length > 1) {
    const numbers = matching.map(({ number }) => `#${number}`)
    return skipped(
      workflowRun,
      `Pull requests ${list(numbers)} share this head, so it isn't clear which change to review.`,
    )
  }
  const pullRequest = matching[0]!
  const number = pullRequest.number
  const author = pullRequest.user?.login
  if (pullRequest.draft) return skipped(workflowRun, `Pull request #${number} is a draft.`)
  if (isAgent(author)) {
    return skipped(workflowRun, `Copilot's coding agent opened pull request #${number}.`)
  }
  if (!pilotAuthors.some((login) => login.toLowerCase() === author?.toLowerCase())) {
    return skipped(
      workflowRun,
      `During the pilot, AI reviews run only on pull requests from ${list(pilotAuthors)}.`,
    )
  }
  return {
    shouldReview: true,
    reason: `Pull request #${number} is ready for review at this head.`,
    headSha: workflowRun.head_sha,
    pullRequestNumber: number,
    baseRef: pullRequest.base.ref,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== "string" || !value) throw new Error(`Missing ${label}.`)
  return value
}

function requiredNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new Error(`Invalid ${label}.`)
  }
  return value
}

function requiredSha(value: unknown, label: string): string {
  const sha = requiredString(value, label)
  if (!/^[0-9a-f]{40,64}$/.test(sha)) throw new Error(`Invalid ${label}.`)
  return sha
}

// A line break in a step output would let the value write other outputs.
function requiredBranch(value: unknown, label: string): string {
  const branch = requiredString(value, label)
  if (/[\x00-\x1f\x7f]/.test(branch)) throw new Error(`Invalid ${label}.`)
  return branch
}

function login(value: unknown, label: string) {
  if (!isRecord(value)) throw new Error(`Missing ${label}.`)
  return { login: requiredString(value.login, label) }
}

function parseWorkflowRun(event: unknown): WorkflowRun {
  if (!isRecord(event) || !isRecord(event.workflow_run)) {
    throw new Error("The workflow_run event payload is missing.")
  }
  const run = event.workflow_run
  const headRepository =
    run.head_repository === null
      ? null
      : isRecord(run.head_repository)
        ? { full_name: requiredString(run.head_repository.full_name, "head repository") }
        : (() => {
            throw new Error("Invalid head repository.")
          })()
  return {
    event: requiredString(run.event, "workflow run event"),
    path: requiredString(run.path, "workflow path"),
    head_sha: requiredSha(run.head_sha, "workflow head SHA"),
    head_branch: requiredString(run.head_branch, "workflow head branch"),
    head_repository: headRepository,
    actor: login(run.actor, "workflow actor"),
    triggering_actor: isRecord(run.triggering_actor)
      ? login(run.triggering_actor, "workflow triggering actor")
      : null,
  }
}

function parsePullRequests(value: unknown): PullRequest[] {
  if (!Array.isArray(value)) throw new Error("Invalid associated pull requests.")
  return value.map((pullRequest) => {
    if (!isRecord(pullRequest) || !isRecord(pullRequest.head) || !isRecord(pullRequest.base)) {
      throw new Error("Invalid associated pull request.")
    }
    if (typeof pullRequest.draft !== "boolean") throw new Error("Invalid pull request draft.")
    const repository = (candidate: unknown) =>
      isRecord(candidate) && typeof candidate.full_name === "string"
        ? { full_name: candidate.full_name }
        : null
    return {
      number: requiredNumber(pullRequest.number, "pull request number"),
      state: requiredString(pullRequest.state, "pull request state"),
      draft: pullRequest.draft,
      user: isRecord(pullRequest.user) ? login(pullRequest.user, "pull request author") : null,
      head: {
        sha: requiredString(pullRequest.head.sha, "pull request head SHA"),
        repo: repository(pullRequest.head.repo),
      },
      base: {
        sha: requiredSha(pullRequest.base.sha, "pull request base SHA"),
        ref: requiredBranch(pullRequest.base.ref, "pull request base branch"),
        repo: repository(pullRequest.base.repo),
      },
    }
  })
}

async function request(url: URL, token: string) {
  const response = await fetch(url, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
  })
  if (!response.ok) throw new Error(`GitHub API request failed with HTTP ${response.status}.`)
  return response
}

async function fetchPages(endpoint: string, apiBase: URL, token: string): Promise<unknown[]> {
  let next: URL | undefined = new URL(endpoint, apiBase)
  const result: unknown[] = []
  while (next) {
    if (next.origin !== apiBase.origin) throw new Error("GitHub API pagination left its origin.")
    const response = await request(next, token)
    const payload: unknown = await response.json()
    if (!Array.isArray(payload))
      throw new Error("GitHub returned an invalid pull requests response.")
    result.push(...payload)
    const link = response.headers.get("link")
    const following = link?.split(",").find((entry) => /;\s*rel="next"/.test(entry))
    const href = following?.match(/<([^>]+)>/)?.[1]
    next = href ? new URL(href) : undefined
  }
  return result
}

export async function resolveReviewTarget(
  event: unknown,
  repository: string,
  apiUrl: string,
  token: string,
): Promise<ReviewTarget> {
  const workflowRun = parseWorkflowRun(event)
  const unsupported = unsupportedRunReason(workflowRun, repository)
  if (unsupported) return skipped(workflowRun, unsupported)
  const [owner, name, ...extra] = repository.split("/")
  if (!owner || !name || extra.length) {
    throw new Error("GITHUB_REPOSITORY must be owner/repository.")
  }
  const apiBase = new URL(apiUrl.endsWith("/") ? apiUrl : `${apiUrl}/`)
  const repositoryPath = `repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`
  const head = workflowRun.head_sha
  const pullRequests = parsePullRequests(
    await fetchPages(`${repositoryPath}/commits/${head}/pulls?per_page=100`, apiBase, token),
  )
  const target = selectReviewTarget({ workflowRun, repository, pullRequests })
  if (!target.shouldReview) return target
  const pullRequest = pullRequests.find(({ number }) => number === target.pullRequestNumber)!
  const comparison: unknown = await (
    await request(
      new URL(`${repositoryPath}/compare/${pullRequest.base.sha}...${head}?per_page=1`, apiBase),
      token,
    )
  ).json()
  if (!isRecord(comparison) || !isRecord(comparison.merge_base_commit)) {
    throw new Error("GitHub returned an invalid comparison.")
  }
  return { ...target, baseSha: requiredSha(comparison.merge_base_commit.sha, "merge base SHA") }
}

async function main() {
  const repository = requiredString(process.env.GITHUB_REPOSITORY, "GITHUB_REPOSITORY")
  const eventPath = requiredString(process.env.GITHUB_EVENT_PATH, "GITHUB_EVENT_PATH")
  const apiUrl = requiredString(process.env.GITHUB_API_URL, "GITHUB_API_URL")
  const token = requiredString(process.env.GH_TOKEN, "GH_TOKEN")
  const outputPath = requiredString(process.env.GITHUB_OUTPUT, "GITHUB_OUTPUT")
  const event: unknown = JSON.parse(await readFile(eventPath, "utf8"))
  const target = await resolveReviewTarget(event, repository, apiUrl, token)
  const output = [
    `should_review=${target.shouldReview}`,
    `reason=${target.reason}`,
    `head_sha=${target.headSha}`,
    `pull_request_number=${target.pullRequestNumber ?? ""}`,
    `base_sha=${target.baseSha ?? ""}`,
    `base_ref=${target.baseRef ?? ""}`,
    "",
  ].join("\n")
  await appendFile(outputPath, output)
  console.log(JSON.stringify(target))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main()
}
