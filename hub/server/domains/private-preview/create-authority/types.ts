export interface ActiveFileRequest {
  sessionDigest: string
  githubRepositoryId: string
  revoked: boolean
}

export interface NextRun<Result> {
  running: Promise<Result> | null
  waiting: Promise<Result> | null
}
