/**
 * An administrator's switch wins. Without one, a repository publishes only when the deployment
 * lists it as switched on by default, so newly connected repositories start off.
 */
export function isPublishingEnabled(
  repository: { githubRepositoryId: string; publishingEnabled: boolean | null },
  defaultRepositoryIds: readonly string[],
) {
  return (
    repository.publishingEnabled ?? defaultRepositoryIds.includes(repository.githubRepositoryId)
  )
}
