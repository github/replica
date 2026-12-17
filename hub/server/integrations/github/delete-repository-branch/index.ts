import { z } from "zod"

import { createGitHubAppJwt } from "../create-github-app-jwt/index.ts"
import type { RepositoryPermissionInput } from "../read-repository-permission/types.ts"
import { GitHubBranchDeletionError } from "./errors.ts"

const tokenSchema = z.object({ token: z.string().min(1).max(2_000) })
const repositorySchema = z.object({
  id: z.number().int().positive(),
  full_name: z
    .string()
    .regex(/^[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/)
    .max(255),
})
const messageSchema = z.object({ message: z.string() }).loose()

async function readMessage(response: Response) {
  const parsed = messageSchema.safeParse(await response.json().catch(() => undefined))
  if (!parsed.success) return null
  // eslint-disable-next-line no-control-regex -- GitHub's explanation is shown to people.
  const message = parsed.data.message.replace(/[\u0000-\u001f\u007f]/g, " ").trim()
  return message ? message.slice(0, 200) : null
}

/**
 * Deletes one branch with an installation token limited to this repository and Contents write.
 * Resolves when GitHub deleted the branch or it was already gone.
 */
export async function deleteRepositoryBranch(
  input: {
    credentials: RepositoryPermissionInput["credentials"]
    githubRepositoryId: bigint
    branchName: string
  },
  request: typeof fetch = fetch,
): Promise<"deleted" | "missing"> {
  const numericId = Number(input.githubRepositoryId)
  if (!Number.isSafeInteger(numericId) || numericId <= 0) {
    throw new GitHubBranchDeletionError("unavailable")
  }
  async function send(path: string, token: string, method: string, body?: unknown) {
    try {
      return await request(new URL(path, "https://api.github.com"), {
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "User-Agent": "Replica-Hub",
          "X-GitHub-Api-Version": "2022-11-28",
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        method,
        body: body ? JSON.stringify(body) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      })
    } catch (error) {
      throw new GitHubBranchDeletionError("unavailable", undefined, { cause: error })
    }
  }

  const tokenResponse = await send(
    `/app/installations/${encodeURIComponent(input.credentials.installationId)}/access_tokens`,
    await createGitHubAppJwt(input.credentials, new Date()),
    "POST",
    { repository_ids: [numericId], permissions: { contents: "write" } },
  )
  // GitHub refuses the token when the installation lacks Contents write or this repository.
  if ([403, 404, 422].includes(tokenResponse.status)) {
    throw new GitHubBranchDeletionError("app_permission")
  }
  if (!tokenResponse.ok) throw new GitHubBranchDeletionError("unavailable")
  const token = tokenSchema.safeParse(await tokenResponse.json().catch(() => undefined))
  if (!token.success) throw new GitHubBranchDeletionError("unavailable")

  const repositoryResponse = await send(`/repositories/${numericId}`, token.data.token, "GET")
  const repository = repositoryResponse.ok
    ? repositorySchema.safeParse(await repositoryResponse.json().catch(() => undefined))
    : null
  if (!repository?.success || repository.data.id !== numericId) {
    throw new GitHubBranchDeletionError("unavailable")
  }
  const [owner, name] = repository.data.full_name.split("/")
  if (!owner || !name || name === "." || name === "..") {
    throw new GitHubBranchDeletionError("unavailable")
  }

  const reference = input.branchName.split("/").map(encodeURIComponent).join("/")
  const response = await send(
    `/repos/${owner}/${name}/git/refs/heads/${reference}`,
    token.data.token,
    "DELETE",
  )
  if (response.status === 204) return "deleted"
  const message = await readMessage(response)
  if (response.status === 422 && message === "Reference does not exist") return "missing"
  if (response.status === 403 && message === "Resource not accessible by integration") {
    throw new GitHubBranchDeletionError("app_permission")
  }
  if (response.status === 403 || response.status === 409 || response.status === 422) {
    throw new GitHubBranchDeletionError("rejected", message ?? undefined)
  }
  throw new GitHubBranchDeletionError("unavailable")
}
