export interface GitHubReviewPerson {
  githubId: number
  login: string
  avatarUrl: string | null
}

export interface GitHubReviewDirectory {
  canRead(
    repositoryId: bigint,
    login: string,
    githubId: number,
    signal?: AbortSignal,
    /** Runs only when GitHub explicitly denies the expected immutable identity. */
    onDenied?: () => Promise<void>,
    /** In-flight evidence may be shared only within the same authority revision. */
    verificationKey?: string,
  ): Promise<boolean>
  find(
    repositoryId: bigint,
    login: string,
    githubId?: number,
    signal?: AbortSignal,
  ): Promise<GitHubReviewPerson | null>
  search(repositoryId: bigint, query: string, signal?: AbortSignal): Promise<GitHubReviewPerson[]>
}
