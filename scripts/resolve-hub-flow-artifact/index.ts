import { appendFile, readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

interface WorkflowRun {
  id: number
  run_attempt: number
  event: string
  path: string
  head_sha: string
  head_branch: string
  head_repository: { full_name: string } | null
  actor: { login: string }
}

interface WorkflowJob {
  name: string
  conclusion: string | null
  steps: { name: string; conclusion: string | null }[]
}

interface WorkflowArtifact {
  id: number
  name: string
  expired: boolean
}

interface PullRequest {
  number: number
  state: string
  head: { sha: string; repo: { full_name: string } | null }
  base: { repo: { full_name: string } | null }
}

interface SelectionInput {
  workflowRun: WorkflowRun
  repository: string
  jobs: WorkflowJob[]
  artifacts: WorkflowArtifact[]
  pullRequests: PullRequest[]
}

export interface JourneyArtifactSelection {
  shouldPublish: boolean
  reason: string
  headSha: string
  runId: number
  runAttempt: number
  pullRequestNumbers: number[]
  artifactId?: number
}

function skipped(workflowRun: WorkflowRun, reason: string): JourneyArtifactSelection {
  return {
    shouldPublish: false,
    reason,
    headSha: workflowRun.head_sha,
    runId: workflowRun.id,
    runAttempt: workflowRun.run_attempt,
    pullRequestNumbers: [],
  }
}

function unsupportedRunReason(workflowRun: WorkflowRun, repository: string) {
  if (workflowRun.event !== "pull_request") {
    return "The completed Hub CI run was not triggered by a pull request."
  }
  if (workflowRun.path.split("@", 1)[0] !== ".github/workflows/hub-ci.yml") {
    return "The completed run did not use the Hub CI workflow."
  }
  if (workflowRun.head_repository?.full_name !== repository) {
    return "Journey Artifacts are not published for fork pull requests."
  }
  if (
    workflowRun.actor.login === "dependabot[bot]" ||
    workflowRun.head_branch.startsWith("dependabot/")
  ) {
    return "Journey Artifacts are not published for Dependabot pull requests."
  }
}

export function selectJourneyArtifactTargets({
  workflowRun,
  repository,
  jobs,
  artifacts,
  pullRequests,
}: SelectionInput): JourneyArtifactSelection {
  const unsupported = unsupportedRunReason(workflowRun, repository)
  if (unsupported) return skipped(workflowRun, unsupported)

  const evidenceJob = jobs.find((job) => job.name === "Journey evidence")
  if (evidenceJob?.conclusion !== "success") {
    return skipped(workflowRun, "The Journey evidence job did not pass.")
  }
  const mediaStep = evidenceJob.steps.find(
    (step) => step.name === "Upload successful journey media",
  )
  if (mediaStep?.conclusion !== "success") {
    return skipped(workflowRun, "The run did not upload successful journey media.")
  }

  const pullRequestNumbers = pullRequests
    .filter(
      (pullRequest) =>
        pullRequest.state === "open" &&
        pullRequest.base.repo?.full_name === repository &&
        pullRequest.head.repo?.full_name === repository &&
        pullRequest.head.sha === workflowRun.head_sha,
    )
    .map(({ number }) => number)
    .sort((left, right) => left - right)
  if (!pullRequestNumbers.length) {
    return skipped(workflowRun, "No open same-repository pull request matches this exact head.")
  }

  // A rerun of only the failed jobs copies the passing Journey evidence job
  // into the new attempt without rerunning its upload, so the newest artifact
  // for this head can carry an attempt number below the run's. Publish the
  // newest unexpired artifact whose attempt is at or below this run's.
  const mediaPrefix = `journey-media-${workflowRun.head_sha}-`
  const candidates = artifacts
    .flatMap((artifact) => {
      if (artifact.expired || !artifact.name.startsWith(mediaPrefix)) return []
      // A malformed suffix such as `2e3`, `2.5` or `2-extra` is not an attempt
      // number; Number.parseInt would read each of them as 2.
      const suffix = artifact.name.slice(mediaPrefix.length)
      return /^\d+$/.test(suffix) ? [{ id: artifact.id, attempt: Number(suffix) }] : []
    })
    .filter(({ attempt }) => attempt >= 1 && attempt <= workflowRun.run_attempt)
    .sort((left, right) => right.attempt - left.attempt || left.id - right.id)

  if (!candidates.length) {
    return {
      ...skipped(
        workflowRun,
        "The successful media upload step has no unexpired artifact for this run.",
      ),
      shouldPublish: true,
      pullRequestNumbers,
    }
  }

  return {
    shouldPublish: true,
    reason: "Passing journey media is available for the exact open PR head.",
    headSha: workflowRun.head_sha,
    runId: workflowRun.id,
    runAttempt: workflowRun.run_attempt,
    pullRequestNumbers,
    artifactId: candidates[0]!.id,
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
  if (!isRecord(run.actor)) throw new Error("The workflow run actor is missing.")
  return {
    id: requiredNumber(run.id, "workflow run ID"),
    run_attempt: requiredNumber(run.run_attempt, "workflow run attempt"),
    event: requiredString(run.event, "workflow run event"),
    path: requiredString(run.path, "workflow path"),
    head_sha: requiredSha(run.head_sha, "workflow head SHA"),
    head_branch: requiredString(run.head_branch, "workflow head branch"),
    head_repository: headRepository,
    actor: { login: requiredString(run.actor.login, "workflow actor") },
  }
}

function parseJobs(value: unknown): WorkflowJob[] {
  if (!isRecord(value) || !Array.isArray(value.jobs)) throw new Error("Invalid workflow jobs.")
  return value.jobs.map((job) => {
    if (!isRecord(job) || !Array.isArray(job.steps)) throw new Error("Invalid workflow job.")
    return {
      name: requiredString(job.name, "workflow job name"),
      conclusion: typeof job.conclusion === "string" ? job.conclusion : null,
      steps: job.steps.map((step) => {
        if (!isRecord(step)) throw new Error("Invalid workflow job step.")
        return {
          name: requiredString(step.name, "workflow step name"),
          conclusion: typeof step.conclusion === "string" ? step.conclusion : null,
        }
      }),
    }
  })
}

function parseArtifacts(value: unknown): WorkflowArtifact[] {
  if (!isRecord(value) || !Array.isArray(value.artifacts)) {
    throw new Error("Invalid workflow artifacts.")
  }
  return value.artifacts.map((artifact) => {
    if (!isRecord(artifact) || typeof artifact.expired !== "boolean") {
      throw new Error("Invalid workflow artifact.")
    }
    return {
      id: requiredNumber(artifact.id, "workflow artifact ID"),
      name: requiredString(artifact.name, "workflow artifact name"),
      expired: artifact.expired,
    }
  })
}

function parsePullRequests(value: unknown): PullRequest[] {
  if (!Array.isArray(value)) throw new Error("Invalid associated pull requests.")
  return value.map((pullRequest) => {
    if (!isRecord(pullRequest) || !isRecord(pullRequest.head) || !isRecord(pullRequest.base)) {
      throw new Error("Invalid associated pull request.")
    }
    const repository = (candidate: unknown) =>
      isRecord(candidate) && typeof candidate.full_name === "string"
        ? { full_name: candidate.full_name }
        : null
    return {
      number: requiredNumber(pullRequest.number, "pull request number"),
      state: requiredString(pullRequest.state, "pull request state"),
      head: {
        sha: requiredString(pullRequest.head.sha, "pull request head SHA"),
        repo: repository(pullRequest.head.repo),
      },
      base: { repo: repository(pullRequest.base.repo) },
    }
  })
}

function collection(value: unknown, name: string): unknown[] {
  if (!isRecord(value) || !Array.isArray(value[name])) {
    throw new Error(`GitHub returned an invalid ${name} response.`)
  }
  return value[name]
}

async function fetchPages(
  endpoint: string,
  apiBase: URL,
  token: string,
  collectionName: "jobs" | "artifacts" | "pull requests",
): Promise<unknown[]> {
  let next: URL | undefined = new URL(endpoint, apiBase)
  const result: unknown[] = []
  while (next) {
    if (next.origin !== apiBase.origin) throw new Error("GitHub API pagination left its origin.")
    const response: Response = await fetch(next, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
      },
    })
    if (!response.ok) throw new Error(`GitHub API request failed with HTTP ${response.status}.`)
    const payload: unknown = await response.json()
    if (collectionName === "pull requests") {
      if (!Array.isArray(payload))
        throw new Error("GitHub returned an invalid pull requests response.")
      result.push(...payload)
    } else {
      result.push(...collection(payload, collectionName))
    }
    const link: string | null = response.headers.get("link")
    const following: string | undefined = link
      ?.split(",")
      .find((entry: string) => /;\s*rel="next"/.test(entry))
    const href: string | undefined = following?.match(/<([^>]+)>/)?.[1]
    next = href ? new URL(href) : undefined
  }
  return result
}

export async function resolveJourneyArtifact(
  event: unknown,
  repository: string,
  apiUrl: string,
  token: string,
): Promise<JourneyArtifactSelection> {
  const workflowRun = parseWorkflowRun(event)
  const unsupported = unsupportedRunReason(workflowRun, repository)
  if (unsupported) return skipped(workflowRun, unsupported)
  const [owner, name, ...extra] = repository.split("/")
  if (!owner || !name || extra.length)
    throw new Error("GITHUB_REPOSITORY must be owner/repository.")
  const apiBase = new URL(apiUrl.endsWith("/") ? apiUrl : `${apiUrl}/`)
  const repositoryPath = `repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`
  const sha = encodeURIComponent(workflowRun.head_sha)
  const runId = workflowRun.id
  const [jobs, artifacts, pullRequests] = await Promise.all([
    fetchPages(
      `${repositoryPath}/actions/runs/${runId}/attempts/${workflowRun.run_attempt}/jobs?per_page=100`,
      apiBase,
      token,
      "jobs",
    ),
    fetchPages(
      `${repositoryPath}/actions/runs/${runId}/artifacts?per_page=100`,
      apiBase,
      token,
      "artifacts",
    ),
    fetchPages(
      `${repositoryPath}/commits/${sha}/pulls?per_page=100`,
      apiBase,
      token,
      "pull requests",
    ),
  ])
  return selectJourneyArtifactTargets({
    workflowRun,
    repository,
    jobs: parseJobs({ jobs }),
    artifacts: parseArtifacts({ artifacts }),
    pullRequests: parsePullRequests(pullRequests),
  })
}

async function main() {
  const repository = requiredString(process.env.GITHUB_REPOSITORY, "GITHUB_REPOSITORY")
  const eventPath = requiredString(process.env.GITHUB_EVENT_PATH, "GITHUB_EVENT_PATH")
  const apiUrl = requiredString(process.env.GITHUB_API_URL, "GITHUB_API_URL")
  const token = requiredString(process.env.GH_TOKEN, "GH_TOKEN")
  const outputPath = requiredString(process.env.GITHUB_OUTPUT, "GITHUB_OUTPUT")
  const event: unknown = JSON.parse(await readFile(eventPath, "utf8"))
  const selection = await resolveJourneyArtifact(event, repository, apiUrl, token)
  const output = [
    `should_publish=${selection.shouldPublish}`,
    `reason=${selection.reason}`,
    `head_sha=${selection.headSha}`,
    `run_id=${selection.runId}`,
    `run_attempt=${selection.runAttempt}`,
    `pull_request_numbers=${JSON.stringify(selection.pullRequestNumbers)}`,
    `artifact_id=${selection.artifactId ?? ""}`,
    "",
  ].join("\n")
  await appendFile(outputPath, output)
  console.log(JSON.stringify(selection))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main()
}
