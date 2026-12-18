import { z } from "zod"

import { readExcludedBuildBranches } from "../../../utils/read-build-branch-policy/index.ts"
import { readBuildWorkflowPaths } from "../../../utils/read-build-workflow-paths/index.ts"
import { createGitHubAppJwt } from "../create-github-app-jwt/index.ts"
import { GitHubCommitLookupError, GitHubProviderRequestError } from "../errors.ts"
import { blobSchema, maximumPrototypeFileBytes } from "./constants.ts"
import type {
  GitHubActionsClientInput,
  GitHubActionsClientOptions,
  GitHubPrototypeFile,
  GitHubWorkflowArtifact,
  GitHubWorkflowRun,
} from "./types.ts"

const tokenSchema = z.looseObject({ token: z.string().min(1) })
const actorSchema = z
  .looseObject({
    id: z.number().int().positive(),
    login: z.string().min(1).max(255),
    avatar_url: z.string().max(2048).nullish(),
  })
  .nullish()
const runSchema = z.looseObject({
  id: z.number().int().positive(),
  run_attempt: z.number().int().positive(),
  path: z.string().max(2048),
  event: z.string().max(100),
  head_branch: z.string().max(255).nullable(),
  head_sha: z.string(),
  status: z.string().max(50),
  conclusion: z.string().max(50).nullable(),
  html_url: z.string().max(2048),
  created_at: z.iso.datetime({ offset: true }),
  run_started_at: z.iso.datetime({ offset: true }).nullish(),
  updated_at: z.iso.datetime({ offset: true }),
  repository: z.looseObject({ id: z.number().int().positive() }),
  actor: actorSchema,
  triggering_actor: actorSchema,
})
const runsSchema = z.looseObject({ workflow_runs: z.array(runSchema) })
const branchHeadsSchema = z.array(
  z.looseObject({
    name: z.string().min(1).max(255),
    commit: z.looseObject({ sha: z.string().regex(/^[0-9a-f]{40}$/) }),
  }),
)
const comparisonSchema = z.looseObject({
  status: z.enum(["ahead", "behind", "diverged"]),
  base_commit: z.looseObject({ sha: z.string().regex(/^[0-9a-f]{40}$/) }),
  merge_base_commit: z.looseObject({ sha: z.string().regex(/^[0-9a-f]{40}$/) }),
})
const artifactsSchema = z.looseObject({
  total_count: z.number().int().nonnegative(),
  artifacts: z.array(
    z.looseObject({
      id: z.number().int().positive(),
      name: z.string().max(255),
      size_in_bytes: z.number().int().nonnegative(),
      expired: z.boolean(),
      created_at: z.iso.datetime({ offset: true }).optional(),
    }),
  ),
})
const maximumArtifactPages = 10
const commitSchema = z.looseObject({
  sha: z.string().regex(/^[0-9a-f]{40}$/),
  author: z.union([actorSchema.nonoptional(), z.strictObject({})]),
})
const maximumConfigurationBytes = 16_384
const repositorySchema = z.looseObject({
  id: z.number().int().positive(),
  default_branch: z.string().min(1).max(255),
})
const referenceSchema = z.looseObject({
  object: z.looseObject({
    type: z.literal("commit"),
    sha: z.string().regex(/^[0-9a-f]{40}$/),
  }),
})
const configurationFileSchema = z.looseObject({
  type: z.literal("file"),
  encoding: z.literal("base64"),
  size: z.number().int().nonnegative().max(maximumConfigurationBytes),
  content: z.string(),
})
const treeSchema = z.looseObject({
  truncated: z.literal(false),
  tree: z
    .array(
      z.looseObject({
        path: z.string().max(255),
        mode: z.string(),
        type: z.string(),
        sha: z.string().regex(/^[0-9a-f]{40}$/),
        size: z.number().int().nonnegative().optional(),
      }),
    )
    .max(2_000),
})

function mapRun(run: z.infer<typeof runSchema>): GitHubWorkflowRun {
  const actor = run.triggering_actor ?? run.actor
  return {
    id: run.id,
    runAttempt: run.run_attempt,
    path: run.path,
    event: run.event,
    headBranch: run.head_branch,
    headSha: run.head_sha,
    status: run.status,
    conclusion: run.conclusion,
    htmlUrl: run.html_url,
    createdAt: new Date(run.created_at),
    ...(run.run_started_at ? { startedAt: new Date(run.run_started_at) } : {}),
    updatedAt: new Date(run.updated_at),
    repositoryId: run.repository.id,
    actor: actor ? { id: actor.id, login: actor.login, avatarUrl: actor.avatar_url ?? null } : null,
  }
}

async function readBounded(response: Response, maximumBytes: number) {
  const length = response.headers.get("content-length")
  const declared = length === null || length.trim() === "" ? Number.NaN : Number(length)
  if (Number.isFinite(declared) && declared > maximumBytes) {
    await response.body?.cancel()
    return undefined
  }
  if (!response.body) return Buffer.alloc(0)
  // An unencoded declared length lets the body fill one buffer instead of chunks and a copy.
  const encoded = (response.headers.get("content-encoding") ?? "identity") !== "identity"
  const exact =
    !encoded && Number.isSafeInteger(declared) && declared >= 0 ? Buffer.alloc(declared) : null
  const chunks: Uint8Array[] = []
  let total = 0
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    if (total + chunk.byteLength > maximumBytes) {
      await response.body.cancel().catch(() => undefined)
      return undefined
    }
    if (exact) {
      if (total + chunk.byteLength > exact.length) {
        await response.body.cancel().catch(() => undefined)
        throw new Error("The artifact download was longer than its declared length.")
      }
      exact.set(chunk, total)
    } else {
      chunks.push(chunk)
    }
    total += chunk.byteLength
  }
  if (!exact) return Buffer.concat(chunks, total)
  if (total !== exact.length) throw new Error("The artifact download ended early.")
  return exact
}

/**
 * Reads workflow runs and artifacts for one repository with a short-lived installation
 * token that only grants Actions and Contents read access to that repository.
 */
export function createGitHubActionsClient(
  input: GitHubActionsClientInput,
  {
    apiUrl = "https://api.github.com",
    fetch: request = fetch,
    now = () => new Date(),
    timeoutMs = 10_000,
    downloadTimeoutMs = 120_000,
  }: GitHubActionsClientOptions = {},
) {
  let token: Promise<string> | undefined
  let configurationRead: Promise<{ defaultBranch: string; configuration: unknown }> | undefined
  const repositoryPath = `/repositories/${input.githubRepositoryId}`

  async function send(path: string, authorization: string, init: RequestInit = {}) {
    try {
      return await request(new URL(path, apiUrl), {
        ...init,
        headers: {
          Accept: "application/vnd.github+json",
          ...(init.headers as Record<string, string> | undefined),
          Authorization: `Bearer ${authorization}`,
          "User-Agent": "Replica-Hub",
          "X-GitHub-Api-Version": "2022-11-28",
          ...(init.body ? { "Content-Type": "application/json" } : {}),
        },
        redirect: init.redirect ?? "error",
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      throw new GitHubProviderRequestError({ cause: error })
    }
  }

  async function parse<Schema extends z.ZodType>(schema: Schema, response: Response) {
    if (!response.ok) throw new GitHubProviderRequestError()
    const body = schema.safeParse(await response.json().catch(() => undefined))
    if (!body.success) throw new GitHubProviderRequestError({ cause: body.error })
    return body.data
  }

  function installationToken() {
    token ??= (async () => {
      const response = await send(
        `/app/installations/${encodeURIComponent(input.installationId)}/access_tokens`,
        await createGitHubAppJwt(input, now()),
        {
          method: "POST",
          body: JSON.stringify({
            repository_ids: [input.githubRepositoryId],
            permissions: { actions: "read", contents: "read" },
          }),
        },
      )
      return (await parse(tokenSchema, response)).token
    })()
    token.catch(() => {
      token = undefined
    })
    return token
  }

  /** Lists one directory, reporting a listing beyond Hub's limits instead of returning part of it. */
  async function readTree(sha: string, authorization: string) {
    const response = await send(`${repositoryPath}/git/trees/${sha}`, authorization)
    if (!response.ok) throw new GitHubProviderRequestError()
    const bytes = await readBounded(response, 1_048_576)
    if (!bytes) return { status: "too-large" as const }
    let value: unknown
    try {
      value = JSON.parse(bytes.toString("utf8"))
    } catch (error) {
      throw new GitHubProviderRequestError({ cause: error })
    }
    const tree = treeSchema.safeParse(value)
    if (!tree.success) return { status: "incomplete" as const, error: tree.error }
    return { status: "ok" as const, entries: tree.data.tree }
  }

  function readConfiguration() {
    configurationRead ??= (async () => {
      const authorization = await installationToken()
      const repository = await parse(repositorySchema, await send(repositoryPath, authorization))
      if (repository.id !== input.githubRepositoryId) throw new GitHubProviderRequestError()
      const defaultBranch = repository.default_branch
      const missing = { defaultBranch, configuration: { version: 1 } }
      const reference = await parse(
        referenceSchema,
        await send(
          `${repositoryPath}/git/ref/heads/${encodeURIComponent(repository.default_branch)}`,
          authorization,
        ),
      )
      async function readConfigurationTree(sha: string) {
        const tree = await readTree(sha, authorization)
        if (tree.status === "too-large") {
          throw new Error(
            "Cannot read .github/replica.json: its configuration directory exceeds the 1 MiB discovery limit.",
          )
        }
        if (tree.status === "incomplete") {
          throw new Error(
            "Cannot read .github/replica.json: GitHub must return a complete configuration directory with at most 2,000 entries.",
            { cause: tree.error },
          )
        }
        return tree.entries
      }
      const directory = (await readConfigurationTree(reference.object.sha)).find(
        (entry) => entry.path === ".github",
      )
      if (!directory) return missing
      if (directory.type !== "tree" || directory.mode !== "040000") {
        throw new Error(".github must be a directory without symbolic links.")
      }
      const entry = (await readConfigurationTree(directory.sha)).find(
        (entry) => entry.path === "replica.json",
      )
      if (!entry) return missing
      if (entry.type !== "blob" || !["100644", "100755"].includes(entry.mode)) {
        throw new Error(".github/replica.json must be a regular file without symbolic links.")
      }
      const response = await send(
        `${repositoryPath}/contents/.github/replica.json?ref=${reference.object.sha}`,
        authorization,
      )
      if (!response.ok) throw new GitHubProviderRequestError()
      const bytes = await readBounded(response, 32_768)
      if (!bytes) {
        throw new Error(".github/replica.json exceeds the 16,384-byte configuration limit.")
      }
      let value: unknown
      try {
        value = JSON.parse(bytes.toString("utf8"))
      } catch (error) {
        throw new GitHubProviderRequestError({ cause: error })
      }
      const file = configurationFileSchema.safeParse(value)
      if (!file.success) {
        throw new Error(
          ".github/replica.json must be a regular JSON file of at most 16,384 bytes on the default branch.",
          { cause: file.error },
        )
      }
      const content = Buffer.from(file.data.content, "base64")
      if (content.length > maximumConfigurationBytes || content.length !== file.data.size) {
        throw new Error(".github/replica.json has an invalid or oversized file size.")
      }
      let configuration: unknown
      try {
        configuration = JSON.parse(content.toString("utf8"))
      } catch (error) {
        throw new Error(".github/replica.json must contain correctly formatted JSON.", {
          cause: error,
        })
      }
      return { defaultBranch, configuration }
    })()
    return configurationRead
  }

  async function getBuildWorkflowPaths() {
    return readBuildWorkflowPaths((await readConfiguration()).configuration)
  }

  async function getBuildBranchPolicy() {
    const { defaultBranch, configuration } = await readConfiguration()
    return { defaultBranch, excludedBranches: readExcludedBuildBranches(configuration) }
  }

  return {
    getBuildWorkflowPaths,
    getBuildBranchPolicy,

    /** Resolves the account GitHub associates with this immutable commit, not its pusher. */
    async getCommitAuthor(commitSha: string) {
      if (!/^[0-9a-f]{40}$/.test(commitSha)) {
        throw new GitHubProviderRequestError({ cause: new Error("Invalid commit SHA.") })
      }
      const response = await send(
        `${repositoryPath}/commits/${commitSha}`,
        await installationToken(),
      )
      if (!response.ok) throw new GitHubCommitLookupError(response.status)
      const commit = await parse(commitSchema, response)
      if (commit.sha !== commitSha) {
        throw new GitHubProviderRequestError({
          cause: new Error("GitHub returned a different commit."),
        })
      }
      return commit.author && "id" in commit.author
        ? {
            providerUserId: String(commit.author.id),
            login: commit.author.login,
            avatarUrl: commit.author.avatar_url ?? null,
          }
        : null
    },

    /**
     * Reads one commit's changes as a unified diff, for an evaluator judging the work. A diff
     * too large to read whole returns null, since a partial one could mislead.
     */
    async getCommitDiff(commitSha: string) {
      if (!/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(commitSha)) {
        throw new GitHubProviderRequestError({ cause: new Error("Invalid commit SHA.") })
      }
      const response = await send(
        `${repositoryPath}/commits/${commitSha}`,
        await installationToken(),
        { headers: { Accept: "application/vnd.github.diff" } },
      )
      if (!response.ok) throw new GitHubCommitLookupError(response.status)
      const bytes = await readBounded(response, 2_097_152)
      return bytes === undefined ? null : bytes.toString("utf8")
    },

    /**
     * Reads the repository-root `.prototype` blob at an exact commit. The tree entry is checked
     * before the blob is read, so a symbolic link or directory is never followed.
     */
    async readPrototypeFile(commitSha: string): Promise<GitHubPrototypeFile> {
      if (!/^[0-9a-f]{40}$/.test(commitSha)) {
        throw new GitHubProviderRequestError({ cause: new Error("Invalid commit SHA.") })
      }
      const authorization = await installationToken()
      const tree = await readTree(commitSha, authorization)
      if (tree.status !== "ok") return { status: "unlistable" }
      const entry = tree.entries.find((entry) => entry.path === ".prototype")
      if (!entry) return { status: "absent" }
      if (entry.type !== "blob" || !["100644", "100755"].includes(entry.mode)) {
        return { status: "not-file" }
      }
      if (entry.size !== undefined && entry.size > maximumPrototypeFileBytes) {
        return { status: "too-large" }
      }
      const response = await send(`${repositoryPath}/git/blobs/${entry.sha}`, authorization)
      if (!response.ok) throw new GitHubProviderRequestError()
      // Base64 and the JSON envelope add about a third to the file's size.
      const bytes = await readBounded(response, maximumPrototypeFileBytes * 2)
      if (!bytes) return { status: "too-large" }
      let value: unknown
      try {
        value = JSON.parse(bytes.toString("utf8"))
      } catch (error) {
        throw new GitHubProviderRequestError({ cause: error })
      }
      const blob = blobSchema.safeParse(value)
      if (!blob.success || blob.data.sha !== entry.sha) {
        throw new GitHubProviderRequestError({ cause: blob.error })
      }
      if (blob.data.size > maximumPrototypeFileBytes) return { status: "too-large" }
      const content = Buffer.from(blob.data.content, "base64")
      if (content.length !== blob.data.size) throw new GitHubProviderRequestError()
      return { status: "found", content }
    },

    /** Lists branch heads without assuming a truncated response is a complete snapshot. */
    async listBranchHeads(): Promise<{ branchName: string; commitSha: string }[]> {
      const heads: { branchName: string; commitSha: string }[] = []
      for (let page = 1; page <= 10; page += 1) {
        const response = await send(
          `${repositoryPath}/branches?per_page=100&page=${page}`,
          await installationToken(),
        )
        const branches = await parse(branchHeadsSchema, response)
        heads.push(
          ...branches.map((branch) => ({
            branchName: branch.name,
            commitSha: branch.commit.sha,
          })),
        )
        if (branches.length < 100) return heads
      }
      throw new GitHubProviderRequestError({
        cause: new Error("Branch discovery exceeded its ten-page limit."),
      })
    },

    /** A shared ancestor is insufficient: the complete saved head must be contained. */
    async isAncestor(base: string, head: string): Promise<boolean> {
      if (!/^[0-9a-f]{40}$/.test(base) || !/^[0-9a-f]{40}$/.test(head)) {
        throw new GitHubProviderRequestError({ cause: new Error("Invalid branch ancestry SHA.") })
      }
      if (base === head) return true
      const comparison = await parse(
        comparisonSchema,
        await send(`${repositoryPath}/compare/${base}...${head}`, await installationToken()),
      )
      const mergeBase = comparison.merge_base_commit.sha
      if (
        comparison.base_commit.sha !== base ||
        (comparison.status === "ahead") !== (mergeBase === base) ||
        (comparison.status === "behind" && mergeBase !== head) ||
        (comparison.status === "diverged" && mergeBase === head)
      ) {
        throw new GitHubProviderRequestError({
          cause: new Error("GitHub returned contradictory branch ancestry."),
        })
      }
      return comparison.status === "ahead"
    },

    /** Returns the run, or null when GitHub no longer has it for this repository. */
    async getWorkflowRun(runId: number): Promise<GitHubWorkflowRun | null> {
      const response = await send(
        `${repositoryPath}/actions/runs/${runId}`,
        await installationToken(),
      )
      if (response.status === 404) return null
      return mapRun(await parse(runSchema, response))
    },

    /**
     * Lists push runs of selected workflows through createdAfter. GitHub caps filtered
     * run searches at 1,000 results; report truncation instead of silently missing runs.
     */
    async listWorkflowRuns(createdAfter: Date, perPage = 50): Promise<GitHubWorkflowRun[]> {
      if (!Number.isInteger(perPage) || perPage < 1 || perPage > 100) {
        throw new Error("GitHub workflow discovery page size must be between 1 and 100.")
      }
      const runs: GitHubWorkflowRun[] = []
      const paths = await getBuildWorkflowPaths()
      for (const path of paths) {
        let complete = false
        for (let page = 1; page <= Math.ceil(1_000 / perPage); page += 1) {
          const query = new URLSearchParams({
            event: "push",
            created: `>=${createdAfter.toISOString().replace(/\.\d{3}Z$/, "Z")}`,
            per_page: String(perPage),
            page: String(page),
          })
          const response = await send(
            `${repositoryPath}/actions/workflows/${encodeURIComponent(path.slice(".github/workflows/".length))}/runs?${query}`,
            await installationToken(),
          )
          if (response.status === 404 && page === 1) {
            complete = true
            break
          }
          const found = (await parse(runsSchema, response)).workflow_runs.map(mapRun)
          runs.push(
            ...found.filter(
              (run) =>
                run.createdAt >= createdAfter &&
                run.repositoryId === input.githubRepositoryId &&
                run.event === "push" &&
                paths.includes(run.path.split("@")[0] ?? ""),
            ),
          )
          if (found.length < perPage || found.some((run) => run.createdAt < createdAfter)) {
            complete = true
            break
          }
        }
        if (!complete) {
          throw new GitHubProviderRequestError({
            cause: new Error("Workflow run discovery reached GitHub's 1,000-result search limit."),
          })
        }
      }
      return [...new Map(runs.map((run) => [run.id, run])).values()]
    },

    async listRunArtifacts(runId: number, name: string): Promise<GitHubWorkflowArtifact[]> {
      const artifacts: GitHubWorkflowArtifact[] = []
      for (let page = 1; page <= maximumArtifactPages; page += 1) {
        const body = await parse(
          artifactsSchema,
          await send(
            `${repositoryPath}/actions/runs/${runId}/artifacts?name=${encodeURIComponent(name)}&per_page=100&page=${page}`,
            await installationToken(),
          ),
        )
        artifacts.push(
          ...body.artifacts
            .filter((artifact) => artifact.name === name)
            .map((artifact) => ({
              id: artifact.id,
              name: artifact.name,
              sizeInBytes: artifact.size_in_bytes,
              expired: artifact.expired,
              ...(artifact.created_at ? { createdAt: new Date(artifact.created_at) } : {}),
            })),
        )
        if (body.artifacts.length < 100 || page * 100 >= body.total_count) return artifacts
      }
      throw new GitHubProviderRequestError()
    },

    /**
     * Downloads an artifact ZIP. Returns "gone" when GitHub has expired or removed it,
     * and "too-large" when it exceeds maximumBytes; transport failures throw.
     */
    async downloadArtifact(artifactId: number, maximumBytes: number) {
      const redirect = await send(
        `${repositoryPath}/actions/artifacts/${artifactId}/zip`,
        await installationToken(),
        { redirect: "manual" },
      )
      if (redirect.status === 404 || redirect.status === 410) return { status: "gone" as const }
      const location = redirect.headers.get("location")
      if (redirect.status !== 302 || !location) throw new GitHubProviderRequestError()
      let url: URL
      try {
        url = new URL(location)
      } catch (error) {
        throw new GitHubProviderRequestError({ cause: error })
      }
      if (url.protocol !== "https:") throw new GitHubProviderRequestError()
      let response: Response
      try {
        // The signed storage URL must not receive the installation token.
        response = await request(url, {
          headers: { "User-Agent": "Replica-Hub" },
          redirect: "error",
          signal: AbortSignal.timeout(downloadTimeoutMs),
        })
      } catch (error) {
        throw new GitHubProviderRequestError({ cause: error })
      }
      if (!response.ok) throw new GitHubProviderRequestError()
      let bytes
      try {
        bytes = await readBounded(response, maximumBytes)
      } catch (error) {
        throw new GitHubProviderRequestError({ cause: error })
      }
      return bytes ? { status: "ok" as const, bytes } : { status: "too-large" as const }
    },
  }
}
