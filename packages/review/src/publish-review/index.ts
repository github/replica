import { execFile } from "node:child_process"
import { readFile, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { promisify } from "node:util"

import { redactSecrets } from "../screen-secrets/index.ts"

const execute = promisify(execFile)

// Pull request artifacts near 4 MB fail, so stop well short of that with a clear error.
export const artifactByteLimit = 3_000_000

export const artifactName = "AI review"

interface PullRequestState {
  state: string
  draft: boolean
  headSha: string
  baseRef: string
  headRepository: string | null
  baseRepository: string | null
}

export type ReadPullRequest = (number: number, repository: string) => Promise<PullRequestState>
export type PublishArtifact = (options: {
  number: number
  repository: string
  bodyFile: string
  head: string
}) => Promise<void>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

async function readPullRequest(number: number, repository: string): Promise<PullRequestState> {
  const { stdout } = await execute(
    "gh",
    [
      "api",
      `repos/${repository}/pulls/${number}`,
      "--jq",
      "{state, draft, headSha: .head.sha, baseRef: .base.ref, headRepository: .head.repo.full_name, baseRepository: .base.repo.full_name}",
    ],
    { timeout: 15_000 },
  )
  const value: unknown = JSON.parse(stdout)
  if (
    !isRecord(value) ||
    typeof value.state !== "string" ||
    typeof value.draft !== "boolean" ||
    typeof value.headSha !== "string" ||
    typeof value.baseRef !== "string" ||
    !(typeof value.headRepository === "string" || value.headRepository === null) ||
    !(typeof value.baseRepository === "string" || value.baseRepository === null)
  ) {
    throw new Error(`GitHub returned an invalid pull request #${number}.`)
  }
  return {
    state: value.state,
    draft: value.draft,
    headSha: value.headSha,
    baseRef: value.baseRef,
    headRepository: value.headRepository,
    baseRepository: value.baseRepository,
  }
}

async function publishArtifact({
  number,
  repository,
  bodyFile,
  head,
}: Parameters<PublishArtifact>[0]) {
  await execute(
    "gh",
    [
      "pr-artifact",
      "publish",
      String(number),
      "--repo",
      repository,
      "--name",
      artifactName,
      "--body-file",
      bodyFile,
      "--commit",
      head,
    ],
    { timeout: 120_000 },
  )
}

// Publishes the review in folder to the pull request, if the pull request is still open, ready,
// at the reviewed head and on the same base branch. Leaves the pull request alone otherwise.
export async function publishReview(
  number: number,
  folder: string,
  head: string,
  baseRef: string,
  {
    repository = process.env.GITHUB_REPOSITORY,
    read = readPullRequest,
    publish = publishArtifact,
    warn = (message: string) => console.log(`::warning::${message}`),
  }: {
    repository?: string | undefined
    read?: ReadPullRequest
    publish?: PublishArtifact
    warn?: (message: string) => void
  } = {},
) {
  if (!Number.isSafeInteger(number) || number < 1) {
    throw new Error("Provide a positive pull request number.")
  }
  if (!/^[0-9a-f]{40,64}$/.test(head)) throw new Error("Provide the full head SHA.")
  if (!baseRef || /[\x00-\x1f\x7f]/.test(baseRef)) {
    throw new Error("Provide the base branch the review was for.")
  }
  if (!repository || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
    throw new Error("GITHUB_REPOSITORY must be owner/repository.")
  }
  const record: unknown = JSON.parse(await readFile(join(folder, "review.json"), "utf8"))
  if (!isRecord(record) || record.head !== head || record.pullRequest !== number) {
    throw new Error(`The review in ${folder} isn't of pull request #${number} at ${head}.`)
  }
  const screened = redactSecrets(await readFile(join(folder, "review.md"), "utf8"))
  if (screened.found > 0) {
    warn(`Removed ${screened.found} possible credentials from the review before publishing it.`)
  }
  const bytes = Buffer.byteLength(screened.text)
  if (bytes > artifactByteLimit) {
    throw new Error(
      `The review is ${bytes} bytes, more than the ${artifactByteLimit} a pull request artifact can safely hold.`,
    )
  }
  const current = await read(number, repository)
  const reason =
    current.state !== "open"
      ? `Pull request #${number} isn't open anymore.`
      : current.draft
        ? `Pull request #${number} is a draft now.`
        : current.headSha !== head
          ? `Pull request #${number} has new commits since the review.`
          : current.baseRef !== baseRef
            ? `Pull request #${number}'s base branch changed since the review.`
            : current.headRepository !== repository || current.baseRepository !== repository
              ? `Pull request #${number} isn't between branches of ${repository}.`
              : undefined
  if (reason) return { published: false, reason }
  const bodyFile = join(folder, "published-review.md")
  await writeFile(bodyFile, screened.text)
  await publish({ number, repository, bodyFile, head })
  return { published: true, reason: `Published the review of ${head} to pull request #${number}.` }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [pullRequest, folder, head, baseRef, ...extra] = process.argv.slice(2)
  if (
    !pullRequest ||
    !/^[1-9]\d*$/.test(pullRequest) ||
    !folder ||
    !head ||
    !baseRef ||
    extra.length
  ) {
    throw new Error(
      "Usage: node packages/review/src/publish-review/index.ts PR_NUMBER FOLDER HEAD_SHA BASE_REF",
    )
  }
  const result = await publishReview(Number(pullRequest), resolve(folder), head, baseRef)
  console.log(JSON.stringify(result))
}
