import { createHash } from "node:crypto"

import { branchPrefixesSchema } from "../../../utils/read-build-branch-policy/index.ts"
import { readBuildWorkflowPaths } from "../../../utils/read-build-workflow-paths/index.ts"
import { BranchExclusionsError } from "../errors.ts"
import { configurationSchema } from "../schemas.ts"
import type { BranchExclusionsSettings, RepositorySettingsClient } from "../types.ts"

export async function readBranchExclusions(client: RepositorySettingsClient, repositoryId: string) {
  const snapshot = await client.readConfiguration()
  let configuration: Record<string, unknown>
  try {
    const value: unknown = JSON.parse(snapshot.configText)
    configurationSchema.parse(value)
    configuration = value as Record<string, unknown>
  } catch {
    throw new BranchExclusionsError(
      422,
      "invalid_configuration",
      ".github/replica.json must contain a valid version 1 JSON object with an optional hub object. Repair it in GitHub before editing these settings.",
    )
  }
  const hub = configuration.hub as Record<string, unknown> | undefined
  const parsed = branchPrefixesSchema.safeParse(
    hub && Object.hasOwn(hub, "excludedBranches") ? hub.excludedBranches : [],
  )
  if (!parsed.success)
    throw new BranchExclusionsError(
      422,
      "invalid_configuration",
      ".github/replica.json hub.excludedBranches must contain up to 50 distinct prefixes of 1–100 characters without spaces or control characters.",
    )
  let selectedWorkflows: string[]
  try {
    const builds = configuration.builds as Record<string, unknown> | undefined
    selectedWorkflows = readBuildWorkflowPaths({
      version: 1,
      ...(builds ? { builds: { workflows: builds.workflows } } : {}),
    })
  } catch {
    throw new BranchExclusionsError(
      422,
      "invalid_configuration",
      ".github/replica.json has an invalid workflow selection. Repair it in GitHub before editing these settings.",
    )
  }
  const missingWorkflow =
    snapshot.workflowFiles !== null &&
    selectedWorkflows.some((path) => !snapshot.workflowFiles!.includes(path))
  const settings: BranchExclusionsSettings = {
    repository: {
      id: repositoryId,
      nameWithOwner: snapshot.nameWithOwner,
      defaultBranch: snapshot.defaultBranch,
    },
    prefixes: parsed.data,
    revision: createHash("sha256")
      .update(
        JSON.stringify([
          repositoryId,
          snapshot.defaultBranch,
          snapshot.headSha,
          snapshot.configSha,
        ]),
      )
      .digest("hex"),
    configText: snapshot.configText,
    workflow: {
      state: missingWorkflow ? "missing" : "unknown",
      detail: missingWorkflow
        ? "A selected Build workflow is missing. Hub applies exclusions to imports, but a workflow must also check them to skip Build jobs."
        : "Hub skips imports for excluded branches. Hub cannot verify that your workflows also skip their Build jobs.",
    },
  }
  return {
    settings,
    headSha: snapshot.headSha,
    configSha: snapshot.configSha,
  }
}
