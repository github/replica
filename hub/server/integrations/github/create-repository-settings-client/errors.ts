export class RepositorySettingsGitHubError extends Error {
  readonly status?: number
  readonly uncertain: boolean
  readonly limited: boolean

  constructor(status?: number, uncertain = false, limited = false) {
    super("GitHub could not complete the repository settings request.")
    this.name = "RepositorySettingsGitHubError"
    this.status = status
    this.uncertain = uncertain
    this.limited = limited
  }
}
