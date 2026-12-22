export class LocalBranchDeletionError extends Error {
  /** Git's own explanation, such as a branch checked out by a worktree. */
  readonly reason: string | null

  constructor(reason: string | null, options?: ErrorOptions) {
    super("Git could not delete the local branch.", options)
    this.name = "LocalBranchDeletionError"
    this.reason = reason
  }
}
