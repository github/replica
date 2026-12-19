export class GitHubBranchDeletionError extends Error {
  readonly code: "app_permission" | "rejected" | "unavailable"
  /** GitHub's own explanation when it refused the deletion, such as a protected branch rule. */
  readonly reason: string | null

  constructor(code: GitHubBranchDeletionError["code"], reason?: string, options?: ErrorOptions) {
    super(`GitHub branch deletion failed: ${code}.`, options)
    this.name = "GitHubBranchDeletionError"
    this.code = code
    this.reason = reason ?? null
  }
}
