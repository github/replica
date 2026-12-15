import { randomUUID } from "node:crypto"

import { maximumConfigurationBytes } from "../../../integrations/github/create-repository-settings-client/constants.ts"
import { RepositorySettingsGitHubError } from "../../../integrations/github/create-repository-settings-client/errors.ts"
import { GitHubProviderRequestError } from "../../../integrations/github/errors.ts"
import { BranchExclusionsError } from "../errors.ts"
import { readBranchExclusions } from "../read-branch-exclusions/index.ts"
import { replaceBranchExclusionsConfig } from "../replace-branch-exclusions-config/index.ts"
import { branchExclusionsInputSchema } from "../schemas.ts"
import type { BranchExclusionsProposal, RepositorySettingsClient } from "../types.ts"

export async function proposeBranchExclusions(
  client: RepositorySettingsClient,
  repositoryId: string,
  input: { prefixes: string[]; revision: string },
  authorize: () => Promise<void>,
): Promise<BranchExclusionsProposal> {
  async function authorizeBeforeWrite() {
    try {
      await authorize()
    } catch (error) {
      if (
        error instanceof BranchExclusionsError ||
        error instanceof RepositorySettingsGitHubError ||
        error instanceof GitHubProviderRequestError
      )
        throw error
      throw new BranchExclusionsError(
        503,
        "proposal_not_started",
        "Hub could not prepare the proposal. No GitHub changes were made. Try again.",
      )
    }
  }

  const parsed = branchExclusionsInputSchema.safeParse(input)
  if (!parsed.success)
    throw new BranchExclusionsError(
      422,
      "invalid_prefixes",
      "Use up to 50 distinct prefixes of 1–100 characters that can start a Git branch name. Remove invalid characters, spaces, and path components.",
    )
  await authorizeBeforeWrite()
  const { settings, headSha, configSha } = await readBranchExclusions(client, repositoryId)
  if (settings.revision !== input.revision)
    throw new BranchExclusionsError(
      409,
      "revision_conflict",
      "The default branch changed. Reload the settings before creating a pull request.",
    )
  const replacement = replaceBranchExclusionsConfig(settings.configText, parsed.data.prefixes)
  const configText = replacement.endsWith("\n") ? replacement : `${replacement}\n`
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
  let mutationAttempted = false
  let committed = false
  try {
    await authorizeBeforeWrite()
    mutationAttempted = true
    await client.createBranch(branch, headSha)
    branchCreated = true
    mutationAttempted = false
    await authorize()
    mutationAttempted = true
    await client.commitConfiguration(branch, configText, configSha)
    committed = true
    mutationAttempted = false
    await authorize()
    mutationAttempted = true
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
    const knownFailure =
      error instanceof BranchExclusionsError ||
      error instanceof RepositorySettingsGitHubError ||
      error instanceof GitHubProviderRequestError
    const uncertain =
      (error instanceof RepositorySettingsGitHubError && error.uncertain) ||
      (mutationAttempted && !knownFailure)
    if (!branchCreated && !uncertain) {
      if (knownFailure) throw error
      throw new BranchExclusionsError(
        503,
        "proposal_not_started",
        "Hub could not prepare the proposal. No GitHub changes were made. Try again.",
      )
    }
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
