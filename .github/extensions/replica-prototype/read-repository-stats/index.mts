import { readRepositoryName } from "../read-repository-name/index.mjs"
import { runCommand } from "../run-command/index.mjs"
import { readRemoteBranch } from "../read-remote-branch/index.mjs"
import { readWorkingTreeChanges } from "../working-tree-changes/index.mjs"
import type { CanvasContext } from "../create-canvas-context/index.mjs"
import { readHubObject } from "../read-hub-object/index.mjs"
import { gitShaPattern } from "../identity-patterns/index.mjs"
import { readBuildWorkflows } from "../read-build-workflows/index.mjs"
import type { BuildWorkflows } from "../read-build-workflows/index.mjs"

export type WorkflowRun = Record<string, unknown> & {
  status: string
  headSha: string
  headBranch: string
}
export type WorkflowStatus = {
  state: string
  detail: string | null
  run: WorkflowRun | null
  lastUpdatedAt?: unknown
  versionCount?: number
}
export type RepositoryStats = Awaited<ReturnType<typeof readRepositoryStats>>

export async function readRepositoryStats(
  context: Pick<CanvasContext, "repositoryPath" | "target" | "urlHost">,
) {
  const [branchResult, commitResult, statusResult, workflows, repositoryResult] = await Promise.all(
    [
      runCommand("git", ["rev-parse", "--abbrev-ref", "HEAD"], context.repositoryPath),
      runCommand("git", ["rev-parse", "HEAD"], context.repositoryPath),
      readWorkingTreeChanges(context.repositoryPath),
      readBuildWorkflows(context.repositoryPath),
      readRepositoryName(context.repositoryPath),
    ],
  )

  const branchName = branchResult.ok ? branchResult.stdout.trim() : null
  const detached = branchName === "HEAD"
  const localBranch = detached ? null : branchName
  const branch = localBranch
  const branchError = localBranch
    ? null
    : detached
      ? "The current Git checkout has a detached HEAD."
      : (!branchResult.ok && branchResult.error) || "The current Git branch is unavailable."
  const repository = repositoryResult.repository || context.target.repository
  const commitSha =
    commitResult.ok && gitShaPattern.test(commitResult.stdout.trim())
      ? commitResult.stdout.trim()
      : null
  const workingTree = statusResult.state
  const [comparison, workflow, remoteBranch] = await Promise.all([
    localBranch
      ? readBranchComparison(context.repositoryPath)
      : { branch: null, source: null, behind: null, error: branchError },
    readWorkflowStatus({
      repositoryPath: context.repositoryPath,
      repository: repositoryResult.repository,
      branch: localBranch,
      commitSha,
      workflows,
    }),
    readRemoteBranch({
      repositoryPath: context.repositoryPath,
      repository: repositoryResult.repository,
      branch: localBranch,
      commitSha,
    }),
  ])
  const [latestBranch, latestCommit, latestRepository] = await Promise.all([
    runCommand("git", ["rev-parse", "--abbrev-ref", "HEAD"], context.repositoryPath),
    runCommand("git", ["rev-parse", "HEAD"], context.repositoryPath),
    readRepositoryName(context.repositoryPath),
  ])
  const checkoutChanged =
    !latestBranch.ok ||
    !latestCommit.ok ||
    latestBranch.stdout.trim() !== branchName ||
    latestCommit.stdout.trim() !== commitSha ||
    latestRepository.repository !== repositoryResult.repository

  return {
    branch,
    branchError,
    comparison,
    repository,
    repositoryError: repository ? null : repositoryResult.error,
    commitSha,
    publishedUrl: context.target.publishedUrl,
    workingTree,
    workingTreeError: statusResult.error ?? null,
    replicaWorkflowExists: workflows.present.length > 0,
    workflow,
    remoteBranch: checkoutChanged
      ? {
          ...remoteBranch,
          state: "unknown",
          error: "The checkout changed during the check. Refresh publication status.",
        }
      : remoteBranch,
    urlHost: context.urlHost,
    refreshedAt: new Date().toISOString(),
  }
}

async function readBranchComparison(repositoryPath: string) {
  const upstream = await runCommand(
    "git",
    ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"],
    repositoryPath,
  )
  let branch = upstream.ok ? upstream.stdout.trim() : ""
  let source = "upstream"
  if (!branch) {
    const main = await runCommand("git", ["branch", "--list", "main"], repositoryPath)
    if (!main.ok) return { branch: null, source: null, behind: null, error: main.error }
    if (!main.stdout.trim()) {
      return {
        branch: null,
        source: null,
        behind: null,
        error: "No upstream or local main branch is available.",
      }
    }
    branch = "main"
    source = "local"
  }

  const result = await runCommand(
    "git",
    ["rev-list", "--left-right", "--count", `${branch}...HEAD`],
    repositoryPath,
  )
  if (!result.ok) return { branch, source, behind: null, error: result.error }
  const counts = /^(\d+)\s+(\d+)\s*$/.exec(result.stdout)
  if (!counts) {
    return {
      branch,
      source,
      behind: null,
      error: "Git returned an invalid branch comparison.",
    }
  }
  return { branch, source, behind: Number(counts[1]), error: null }
}

async function readWorkflowStatus({
  repositoryPath,
  repository,
  branch,
  commitSha,
  workflows,
}: {
  repositoryPath: string
  repository: string | null
  branch: string | null
  commitSha: string | null
  workflows: BuildWorkflows
}): Promise<WorkflowStatus> {
  if (!workflows.present.length) {
    const missing = `${workflows.configured.join(", ")} ${workflows.configured.length === 1 ? "is" : "are"} not present.`
    return {
      state: "not_published",
      detail: workflows.error ? `${workflows.error} ${missing}` : missing,
      run: null,
    }
  }
  if (!branch) {
    return {
      state: "unavailable",
      detail: "The current git branch is unavailable.",
      run: null,
    }
  }
  if (!repository || !commitSha) {
    return {
      state: "unavailable",
      detail: "The GitHub origin or checkout commit could not be verified.",
      run: null,
    }
  }

  // Several selected workflows may run for one commit; newest first matches gh's single-workflow order.
  const runs: WorkflowRun[] = []
  for (const workflow of workflows.present) {
    const result = await readWorkflowRuns({
      repositoryPath,
      repository,
      branch,
      commitSha,
      workflow,
    })
    if ("error" in result) return { state: "unavailable", detail: result.error, run: null }
    runs.push(...result.runs)
  }
  runs.sort(
    (left, right) =>
      readCreatedAt(right).localeCompare(readCreatedAt(left)) ||
      Number(right.databaseId) - Number(left.databaseId),
  )
  const successfulRuns = runs.filter(
    (candidate) => candidate.status === "completed" && candidate.conclusion === "success",
  )
  const candidate = runs.find(
    (candidate) => candidate.headSha === commitSha && candidate.headBranch === branch,
  )
  if (!candidate) {
    return {
      state: "not_published",
      detail: `No Replica workflow run was found for ${branch} at ${commitSha.slice(0, 7)}.`,
      run: null,
    }
  }

  const run: WorkflowRun = {
    ...candidate,
    conclusion:
      candidate.status !== "completed" && candidate.conclusion === "" ? null : candidate.conclusion,
  }

  if (run.status !== "completed") {
    return {
      state: "in_progress",
      detail: `Replica workflow is ${formatStatus(run.status)}.`,
      run,
    }
  }
  if (run.conclusion === "success") {
    const actorResult = await readWorkflowActor({
      repositoryPath,
      repository,
      runId: run.databaseId,
    })

    return {
      state: "succeeded",
      detail: "The latest Replica workflow completed successfully.",
      run: {
        ...run,
        actor: actorResult.actor,
        actorError: actorResult.error,
      },
      lastUpdatedAt: run.updatedAt,
      versionCount: successfulRuns.length,
    }
  }

  return {
    state: "failed",
    detail: `The latest Replica workflow finished with ${formatStatus(run.conclusion || "an unknown result")}.`,
    run,
  }
}

async function readWorkflowRuns({
  repositoryPath,
  repository,
  branch,
  commitSha,
  workflow,
}: {
  repositoryPath: string
  repository: string
  branch: string
  commitSha: string
  workflow: string
}): Promise<{ runs: WorkflowRun[] } | { error: string }> {
  const result = await runCommand(
    "gh",
    [
      "run",
      "list",
      "--repo",
      `github.com/${repository}`,
      "--workflow",
      workflow,
      "--branch",
      branch,
      "--commit",
      commitSha,
      // Hub imports only push runs, so manual runs of the same workflow don't count.
      "--event",
      "push",
      "--limit",
      "100",
      "--json",
      "status,conclusion,createdAt,updatedAt,url,headSha,headBranch,databaseId",
    ],
    repositoryPath,
  )
  if (!result.ok) return { error: result.error }
  let runs: unknown
  try {
    runs = JSON.parse(result.stdout)
  } catch {
    return { error: "GitHub CLI returned invalid workflow data." }
  }
  if (
    !Array.isArray(runs) ||
    !runs.every((candidate: unknown): candidate is WorkflowRun => {
      const run = readHubObject(candidate)
      return Boolean(
        run &&
        typeof run.status === "string" &&
        typeof run.headSha === "string" &&
        typeof run.headBranch === "string" &&
        typeof run.databaseId === "number" &&
        Number.isSafeInteger(run.databaseId) &&
        run.databaseId > 0,
      )
    })
  )
    return { error: "GitHub CLI returned invalid workflow data." }
  return { runs }
}

async function readWorkflowActor({
  repositoryPath,
  repository,
  runId,
}: {
  repositoryPath: string
  repository: string
  runId: unknown
}) {
  if (!repository || !runId || (typeof runId !== "string" && typeof runId !== "number")) {
    return {
      actor: null,
      error: "The workflow publisher is unavailable.",
    }
  }

  const runResult = await runCommand(
    "gh",
    ["api", `repos/${repository}/actions/runs/${String(runId)}`],
    repositoryPath,
  )
  if (!runResult.ok) {
    return {
      actor: null,
      error: runResult.error,
    }
  }

  let workflowRun: unknown
  try {
    workflowRun = JSON.parse(runResult.stdout)
  } catch {
    return {
      actor: null,
      error: "GitHub CLI returned invalid workflow actor data.",
    }
  }

  const actor = readHubObject(readHubObject(workflowRun)?.actor)
  const login = actor?.login
  if (typeof login !== "string" || login === "") {
    return {
      actor: null,
      error: "The workflow publisher is unavailable.",
    }
  }

  const profileResult = await runCommand(
    "gh",
    ["api", `users/${encodeURIComponent(login)}`],
    repositoryPath,
  )
  let profile: Record<string, unknown> | undefined
  if (profileResult.ok) {
    try {
      profile = readHubObject(JSON.parse(profileResult.stdout))
    } catch {
      profile = undefined
    }
  }

  return {
    actor: {
      login,
      name: typeof profile?.name === "string" && profile.name.trim() ? profile.name.trim() : null,
      avatarUrl: actor?.avatar_url || profile?.avatar_url || null,
    },
    error: profileResult.ok ? null : profileResult.error,
  }
}

function readCreatedAt(run: WorkflowRun) {
  return typeof run.createdAt === "string" ? run.createdAt : ""
}

function formatStatus(value: unknown) {
  return String(value).replaceAll("_", " ")
}
