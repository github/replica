import { execFile } from "node:child_process"
import { promisify } from "node:util"

import { z } from "zod"

/** Reads eligibility without treating unavailable plan information as a free plan. */
export async function readVideoUploadLimit(repository: string) {
  const execute = promisify(execFile)
  async function api(endpoint: string, filter: string) {
    const { stdout } = await execute(
      "gh",
      ["api", "--hostname", "github.com", endpoint, "--jq", filter],
      {
        timeout: 15_000,
      },
    )
    return JSON.parse(stdout) as unknown
  }
  const repo = z
    .object({
      owner: z.object({ login: z.string(), type: z.enum(["Organization", "User"]) }),
      push: z.boolean(),
      visibility: z.string(),
    })
    .parse(
      await api(
        `repos/${repository}`,
        "{owner: {login: .owner.login, type: .owner.type}, push: .permissions.push, visibility}",
      ),
    )
  if (!repo.push)
    throw new Error("Publishing attachments requires push access to the target repository.")
  if (repo.visibility !== "public")
    throw new Error("This evidence workflow only prepares public PR attachments.")
  const fallback = {
    bytes: 10_000_000,
    reason:
      "Video upload eligibility is unknown; using 10 MB. GitHub remains the authority at upload.",
  }
  try {
    const viewer = z
      .object({ login: z.string(), plan: z.string().nullable() })
      .parse(await api("user", "{login, plan: .plan.name}"))
    const ownerPlan =
      repo.owner.type === "Organization"
        ? z
            .object({ plan: z.string().nullable() })
            .parse(await api(`orgs/${repo.owner.login}`, "{plan: .plan.name}")).plan
        : repo.owner.login === viewer.login
          ? viewer.plan
          : null
    if (ownerPlan === "free")
      return { bytes: 10_000_000, reason: "The repository owner uses a free GitHub plan." }
    if (
      !ownerPlan ||
      !["team", "enterprise", "business", "business_plus", "pro"].includes(ownerPlan)
    ) {
      return fallback
    }
    if (repo.owner.type === "Organization") {
      // Push access plus an authenticated user identifies a member or outside collaborator.
      const { permission } = z
        .object({ permission: z.string() })
        .parse(
          await api(`repos/${repository}/collaborators/${viewer.login}/permission`, "{permission}"),
        )
      if (!["admin", "maintain", "write"].includes(permission)) return fallback
    } else if (repo.owner.login !== viewer.login) {
      return fallback
    }
    return {
      bytes: 100_000_000,
      reason:
        "The repository owner has a paid plan and the uploader is eligible for 100 MB videos.",
    }
  } catch (error) {
    if (!(error instanceof Error)) throw error
    return {
      ...fallback,
      reason: `${fallback.reason} Could not read owner or uploader eligibility.`,
    }
  }
}
