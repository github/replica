import { z } from "zod"

import { githubInstallationSettingsUrl } from "../../../utils/github-installation-settings-url/index.ts"
import { createGitHubAppJwt } from "../create-github-app-jwt/index.ts"
import {
  fileSchema,
  installationSchema,
  maximumConfigurationBytes,
  referenceSchema,
  repositorySchema,
  tokenSchema,
  treeSchema,
} from "./constants.ts"
import { RepositorySettingsGitHubError } from "./errors.ts"
import type { RepositorySettingsClientInput, RepositorySettingsPermissions } from "./types.ts"

export function createRepositorySettingsClient(
  { credentials, githubRepositoryId }: RepositorySettingsClientInput,
  request: typeof fetch = fetch,
) {
  const numericId = Number(githubRepositoryId)
  if (!Number.isSafeInteger(numericId) || numericId <= 0) throw new RepositorySettingsGitHubError()
  const repositoryPath = `/repositories/${numericId}`
  let readToken: string | undefined
  let writeToken: string | undefined
  let createdBranch: string | undefined

  async function send<Schema extends z.ZodType>(
    path: string,
    token: string,
    schema: Schema,
    method: "GET" | "POST" | "PUT" = "GET",
    body?: unknown,
  ): Promise<z.infer<Schema>> {
    const mutation = method !== "GET" && !path.startsWith("/app/")
    let response: Response
    try {
      response = await request(new URL(path, "https://api.github.com"), {
        method,
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "User-Agent": "Replica-Hub",
          "X-GitHub-Api-Version": "2022-11-28",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      })
    } catch {
      // Transport failures may happen after GitHub accepted a mutation. Never retain credentials.
      throw new RepositorySettingsGitHubError(undefined, mutation)
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      const limited =
        response.status === 429 ||
        response.headers.get("x-ratelimit-remaining") === "0" ||
        response.headers.has("retry-after")
      throw new RepositorySettingsGitHubError(
        response.status,
        mutation && response.status >= 500,
        limited,
      )
    }
    try {
      const reader = response.body?.getReader()
      if (!reader) throw new RepositorySettingsGitHubError()
      const chunks: Uint8Array[] = []
      let total = 0
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          total += value.byteLength
          if (total > 1_048_576) throw new RepositorySettingsGitHubError()
          chunks.push(value)
        }
      } finally {
        await reader.cancel().catch(() => undefined)
        reader.releaseLock()
      }
      return schema.parse(
        JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))),
      )
    } catch {
      throw new RepositorySettingsGitHubError(undefined, mutation)
    }
  }

  async function mint(write: boolean) {
    const result = await send(
      `/app/installations/${encodeURIComponent(credentials.installationId)}/access_tokens`,
      await createGitHubAppJwt(credentials, new Date()),
      tokenSchema,
      "POST",
      {
        repository_ids: [numericId],
        permissions: write ? { contents: "write", pull_requests: "write" } : { contents: "read" },
      },
    )
    const lifetime = Date.parse(result.expires_at) - Date.now()
    if (
      lifetime < 60_000 ||
      lifetime > 65 * 60_000 ||
      (write &&
        (result.permissions.contents !== "write" || result.permissions.pull_requests !== "write"))
    )
      throw new RepositorySettingsGitHubError()
    return result.token
  }

  async function readAuthorization() {
    readToken ??= await mint(false)
    return readToken
  }

  return {
    async readConfiguration() {
      const token = await readAuthorization()
      const repository = await send(repositoryPath, token, repositorySchema)
      if (repository.id !== numericId || [".", ".."].includes(repository.full_name.split("/")[1]!))
        throw new RepositorySettingsGitHubError()
      const reference = await send(
        `${repositoryPath}/git/ref/heads/${encodeURIComponent(repository.default_branch)}`,
        token,
        referenceSchema,
      )
      if (reference.ref !== `refs/heads/${repository.default_branch}`)
        throw new RepositorySettingsGitHubError()
      const headSha = reference.object.sha
      const root = await send(`${repositoryPath}/git/trees/${headSha}`, token, treeSchema)
      const directory = root.tree.find(({ path }) => path === ".github")
      if (directory && (directory.type !== "tree" || directory.mode !== "040000"))
        throw new RepositorySettingsGitHubError()
      const entries = directory
        ? (await send(`${repositoryPath}/git/trees/${directory.sha}`, token, treeSchema)).tree
        : []
      const config = entries.find(({ path }) => path === "replica.json")
      let configText = '{\n  "version": 1\n}\n'
      if (config) {
        if (config.type !== "blob" || !["100644", "100755"].includes(config.mode))
          throw new RepositorySettingsGitHubError()
        const file = await send(`${repositoryPath}/git/blobs/${config.sha}`, token, fileSchema)
        const bytes = Buffer.from(file.content, "base64")
        if (
          file.sha !== config.sha ||
          bytes.length !== file.size ||
          bytes.length > maximumConfigurationBytes
        )
          throw new RepositorySettingsGitHubError()
        try {
          configText = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
        } catch {
          throw new RepositorySettingsGitHubError()
        }
      }
      let workflowFiles: string[] | null = null
      const workflows = entries.find(({ path }) => path === "workflows")
      if (!workflows) workflowFiles = []
      else if (workflows.type === "tree" && workflows.mode === "040000") {
        try {
          workflowFiles = (
            await send(`${repositoryPath}/git/trees/${workflows.sha}`, token, treeSchema)
          ).tree
            .filter(({ type, mode }) => type === "blob" && ["100644", "100755"].includes(mode))
            .map(({ path }) => `.github/workflows/${path}`)
        } catch {
          // Workflow discovery is advisory; a failed check must not fabricate a missing gate.
        }
      }
      return {
        nameWithOwner: repository.full_name,
        defaultBranch: repository.default_branch,
        headSha,
        configSha: config?.sha ?? null,
        configText,
        workflowFiles,
      }
    },
    async probePermissions(): Promise<RepositorySettingsPermissions> {
      writeToken = undefined
      let settingsUrl: string | undefined
      try {
        const installation = await send(
          `/app/installations/${encodeURIComponent(credentials.installationId)}`,
          await createGitHubAppJwt(credentials, new Date()),
          installationSchema,
        )
        if (
          String(installation.id) !== credentials.installationId ||
          String(installation.app_id) !== credentials.appId ||
          installation.suspended_at !== null
        )
          throw new RepositorySettingsGitHubError()
        settingsUrl = githubInstallationSettingsUrl(
          installation.html_url,
          credentials.installationId,
        )
        if (
          installation.permissions.contents !== "write" ||
          installation.permissions.pull_requests !== "write"
        ) {
          return {
            state: "missing",
            detail:
              "The GitHub App needs Contents and Pull requests write permissions. Ask the App or organization owner to approve them, or copy the config and open a pull request manually.",
            ...(settingsUrl ? { settingsUrl } : {}),
          }
        }
        writeToken = await mint(true)
        return {
          state: "available",
          detail: "The GitHub App can request a pull request for this repository.",
        }
      } catch {
        return {
          state: "unknown",
          detail:
            "GitHub could not verify the required repository permissions. Check again, or copy the config and open a pull request manually.",
          ...(settingsUrl ? { settingsUrl } : {}),
        }
      }
    },
    async createBranch(branch: string, headSha: string) {
      if (
        !writeToken ||
        createdBranch ||
        !/^replica\/branch-exclusions\/[A-Za-z0-9-]+$/.test(branch)
      )
        throw new RepositorySettingsGitHubError()
      const result = await send(`${repositoryPath}/git/refs`, writeToken, referenceSchema, "POST", {
        ref: `refs/heads/${branch}`,
        sha: headSha,
      })
      if (result.ref !== `refs/heads/${branch}` || result.object.sha !== headSha)
        throw new RepositorySettingsGitHubError(undefined, true)
      createdBranch = branch
    },
    async commitConfiguration(branch: string, configText: string, configSha: string | null) {
      if (!writeToken || createdBranch !== branch) throw new RepositorySettingsGitHubError()
      await send(
        `${repositoryPath}/contents/.github/replica.json`,
        writeToken,
        z.object({ commit: z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/) }) }),
        "PUT",
        {
          branch,
          message: "chore: update excluded branch prefixes",
          content: Buffer.from(configText, "utf8").toString("base64"),
          ...(configSha ? { sha: configSha } : {}),
        },
      )
    },
    async createPullRequest(branch: string, base: string) {
      if (!writeToken || createdBranch !== branch) throw new RepositorySettingsGitHubError()
      return send(
        `${repositoryPath}/pulls`,
        writeToken,
        z.object({ number: z.number().int().positive(), html_url: z.string() }),
        "POST",
        {
          title: "chore: update excluded branch prefixes",
          head: branch,
          base,
          body: "Update hub.excludedBranches in .github/replica.json. Merge this pull request to apply the exclusions to new Hub imports. Skipping Build jobs also requires a workflow that checks these prefixes.",
        },
      )
    },
  }
}
