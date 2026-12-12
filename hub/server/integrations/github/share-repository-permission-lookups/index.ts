import type {
  RepositoryPermission,
  RepositoryPermissionInput,
} from "../read-repository-permission/types.ts"

type Lookup = Promise<RepositoryPermission | null>

/**
 * Lets requests that arrive together, such as the data requests of one page
 * navigation, share a single GitHub permission lookup.
 *
 * An answer is never kept after its lookup settles, so every later request still
 * checks current GitHub permission. The key includes Hub's repository access
 * revision, so a lookup started before a recorded access change is not shared
 * with requests that start after it.
 */
export function shareRepositoryPermissionLookups() {
  const pending = new Map<string, Lookup>()

  return function read(
    input: Omit<RepositoryPermissionInput, "credentials">,
    revision: number,
    load: () => Lookup,
  ): Lookup {
    const key = [
      revision,
      input.githubRepositoryId,
      input.subject,
      input.login.toLowerCase(),
      input.branchName ?? "",
    ].join("\u0000")
    const existing = pending.get(key)
    if (existing) return existing
    const lookup = load().finally(() => pending.delete(key))
    pending.set(key, lookup)
    return lookup
  }
}
