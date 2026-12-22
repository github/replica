import { execFile } from "node:child_process"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { promisify } from "node:util"

import { z } from "zod"

import { prepareFlowUpload } from "../prepare-flow-upload/index.ts"

const execute = promisify(execFile)

function isNumberArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((number: unknown) => typeof number === "number")
}

async function readPullRequest(prNumber: string, repository: string) {
  const { stdout } = await execute(
    "gh",
    [
      "api",
      `repos/${repository}/pulls/${prNumber}`,
      "--jq",
      "{state, head: (.head | {sha, repo: (.repo | if . then {full_name} else null end)}), base: (.base | {repo: (.repo | if . then {full_name} else null end)})}",
    ],
    { timeout: 15_000 },
  )
  return z
    .object({
      state: z.string(),
      head: z.object({
        sha: z.string().regex(/^[0-9a-f]{40,64}$/),
        repo: z.object({ full_name: z.string() }).nullable(),
      }),
      base: z.object({ repo: z.object({ full_name: z.string() }).nullable() }),
    })
    .parse(JSON.parse(stdout))
}

async function isExactPullRequest(prNumber: string, repository: string, expectedHead: string) {
  const pullRequest = await readPullRequest(prNumber, repository)
  return (
    pullRequest.state === "open" &&
    pullRequest.head.sha === expectedHead &&
    pullRequest.head.repo?.full_name === repository &&
    pullRequest.base.repo?.full_name === repository
  )
}

export async function publishFlowArtifacts(
  pullRequestNumbers: number[],
  directory: string,
  expectedHead: string,
) {
  if (
    !pullRequestNumbers.length ||
    pullRequestNumbers.some((number) => !Number.isSafeInteger(number) || number < 1) ||
    new Set(pullRequestNumbers).size !== pullRequestNumbers.length
  ) {
    throw new Error("Provide unique positive pull request numbers.")
  }
  if (!/^[0-9a-f]{40,64}$/.test(expectedHead)) throw new Error("Provide the full PR head SHA.")
  const repository = process.env.GITHUB_REPOSITORY
  if (!repository || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
    throw new Error("GITHUB_REPOSITORY must be owner/repository.")
  }
  const publishedPullRequests: number[] = []
  for (const number of pullRequestNumbers) {
    const prNumber = String(number)
    const pr = `https://github.com/${repository}/pull/${prNumber}`
    if (!(await isExactPullRequest(prNumber, repository, expectedHead))) continue

    const prepared = await prepareFlowUpload(pr, directory, { expectedHead })
    if (!prepared.journeys.length) throw new Error("The run has no recorded journeys.")
    // Keep each pull request Artifact below GitHub's 50-attachment limit.
    let current = true
    for (const journey of prepared.journeys) {
      // Each publication can take minutes; recheck authority before every write.
      current = await isExactPullRequest(prNumber, repository, expectedHead)
      if (!current) break
      const attachments = journey.attachments.flatMap((file) => ["--attach", file])
      await execute(
        "gh",
        [
          "pr-artifact",
          "publish",
          prNumber,
          "--repo",
          repository,
          "--name",
          `Journey evidence CI - ${journey.id}`,
          "--body-file",
          journey.bodyFile,
          "--commit",
          expectedHead,
          ...attachments,
        ],
        { timeout: 120_000 },
      )
    }
    if (current) publishedPullRequests.push(number)
  }
  return { published: publishedPullRequests.length > 0, publishedPullRequests }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [pullRequests, directory, head, ...extra] = process.argv.slice(2)
  if (!pullRequests || !directory || !head || extra.length) {
    throw new Error(
      "Usage: node script/publish-flow-artifact/index.ts PR_NUMBERS_JSON MEDIA_DIRECTORY HEAD_SHA",
    )
  }
  const numbers: unknown = JSON.parse(pullRequests)
  if (!isNumberArray(numbers)) {
    throw new Error("PR_NUMBERS_JSON must be an array of numbers.")
  }
  console.log(JSON.stringify(await publishFlowArtifacts(numbers, directory, head)))
}
