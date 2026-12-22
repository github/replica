export function isExcludedBuildBranch(branch: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => branch.startsWith(prefix))
}
