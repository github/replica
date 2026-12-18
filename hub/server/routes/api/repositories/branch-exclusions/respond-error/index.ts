import type { Response } from "express"

import { BranchExclusionsError } from "../../../../../domains/repository-settings/errors.ts"
import { RepositorySettingsGitHubError } from "../../../../../integrations/github/create-repository-settings-client/errors.ts"
import { GitHubProviderRequestError } from "../../../../../integrations/github/errors.ts"

export function respondBranchExclusionsError(response: Response, error: unknown) {
  if (error instanceof BranchExclusionsError) {
    response.status(error.status).json({ code: error.code, error: error.message })
    return true
  }
  if (
    error instanceof RepositorySettingsGitHubError ||
    error instanceof GitHubProviderRequestError
  ) {
    response.status(503).json({
      code: "github_unavailable",
      error:
        "GitHub could not safely read the repository config or complete this request. Check the repository before trying again.",
    })
    return true
  }
  return false
}
