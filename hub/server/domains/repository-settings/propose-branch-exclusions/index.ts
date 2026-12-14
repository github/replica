import { randomUUID } from "node:crypto"

import { maximumConfigurationBytes } from "../../../integrations/github/create-repository-settings-client/constants.ts"
import { RepositorySettingsGitHubError } from "../../../integrations/github/create-repository-settings-client/errors.ts"
import { BranchExclusionsError } from "../errors.ts"
import { readBranchExclusions } from "../read-branch-exclusions/index.ts"
import { branchExclusionsInputSchema } from "../schemas.ts"
import type { BranchExclusionsProposal, RepositorySettingsClient } from "../types.ts"

export async function proposeBranchExclusions(
  client: RepositorySettingsClient,
  repositoryId: string,
  input: { prefixes: string[]; revision: string },
  authorize: () => Promise<void>,
): Promise<BranchExclusionsProposal> {
  const parsed = branchExclusionsInputSchema.safeParse(input)
  if (!parsed.success)
    throw new BranchExclusionsError(
      422,
      "invalid_prefixes",
      "Use up to 50 distinct prefixes of 1–100 characters that can start a Git branch name. Remove invalid characters, spaces, and path components.",
    )
  await authorize()
  const { settings, configuration, headSha, configSha } = await readBranchExclusions(
    client,
    repositoryId,
  )
  if (settings.revision !== input.revision)
    throw new BranchExclusionsError(
      409,
      "revision_conflict",
      "The default branch changed. Reload the settings before creating a pull request.",
    )
  const configText = `${JSON.stringify(
    {
      ...configuration,
      hub: {
        ...(configuration.hub as Record<string, unknown> | undefined),
        excludedBranches: parsed.data.prefixes,
      },
    },
    null,
    2,
  )}\n`
  if (Buffer.byteLength(configText, "utf8") > maximumConfigurationBytes)
    throw new BranchExclusionsError(
      422,
      "configuration_too_large",
      "The updated .github/replica.json exceeds the 16 KiB limit.",
    )
  const permissions = await client.probePermissions()
  if (permissions.state !== "available")
    throw new BranchExclusionsError(
      permissions.state === "missing" ? 403 : 503,
      permissions.state === "missing" ? "permissions_missing" : "permissions_unknown",
      permissions.detail,
    )
  const branch = `replica/branch-exclusions/${randomUUID()}`
  const repositoryUrl = `https://github.com/${settings.repository.nameWithOwner}`
  const branchUrl = `${repositoryUrl}/tree/${branch}`
  let branchCreated = false
  let committed = false
  try {
    await authorize()
    await client.createBranch(branch, headSha)
    branchCreated = true
    await authorize()
    await client.commitConfiguration(branch, configText, configSha)
    committed = true
    await authorize()
    const pullRequest = await client.createPullRequest(branch, settings.repository.defaultBranch)
    const pullRequestUrl = `${repositoryUrl}/pull/${pullRequest.number}`
    if (pullRequest.html_url !== pullRequestUrl)
      throw new RepositorySettingsGitHubError(undefined, true)
    return {
      state: "created",
      message: "Pull request created. Merge it in GitHub to save these settings.",
      pullRequestUrl,
      branchUrl,
    }
  } catch (error) {
    const uncertain = error instanceof RepositorySettingsGitHubError && error.uncertain
    if (!branchCreated && !uncertain) throw error
    return {
      state: uncertain ? "uncertain" : "partial",
      message: uncertain
        ? "GitHub did not confirm the last step. Check the proposal branch and repository pull requests before trying again; the request was not retried."
        : committed
          ? "The config was committed to the proposal branch, but the pull request was not created. Open a pull request from that branch after checking your access."
          : "The proposal branch was created, but the config was not committed. Check that branch before creating another proposal.",
      branchUrl,
    }
  }
}
