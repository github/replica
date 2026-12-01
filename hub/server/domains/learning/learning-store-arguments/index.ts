/**
 * Names a repository's store for package commands. A Hub store may still hold records
 * under the Hub repository ID, so the package moves them to the GitHub scope. A Solo
 * store has no Hub ID, so it gets none and a read leaves it unchanged.
 */
export function learningStoreArguments(store: {
  directory: string
  repositoryScope: string
  repositoryId?: string
  soloStoreKey?: string
}) {
  if (
    !/^github\.com\/repositories\/[1-9][0-9]*$/.test(store.repositoryScope) &&
    !/^local\/repositories\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(
      store.repositoryScope,
    )
  ) {
    throw new Error("The repository learning scope must contain a GitHub or local learning ID.")
  }
  const args = ["--dir", store.directory, "--repository", store.repositoryScope]
  if (store.repositoryId)
    return [...args, "--legacy-repository", `github.com/repositories/${store.repositoryId}`]
  if (!store.soloStoreKey) throw new Error("A local learning store needs its inspected identity.")
  return [...args, "--solo-store", store.soloStoreKey]
}
