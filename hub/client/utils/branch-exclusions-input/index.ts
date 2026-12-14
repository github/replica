import { branchPrefixError } from "../branch-prefix-error"

export function branchExclusionsInput(value: string, existing: string[] = []) {
  const prefixes = value
    .split(/[,\s]+/u)
    .map((prefix) => prefix.trim())
    .filter(Boolean)
    .map((prefix) => (prefix.endsWith("/") ? prefix : `${prefix}/`))
  const invalid = prefixes.find((prefix) => branchPrefixError(prefix))
  const combined = [...existing, ...prefixes]
  const error =
    combined.length > 50
      ? "Use at most 50 prefixes."
      : invalid
        ? `Cannot add "${invalid}": ${branchPrefixError(invalid)}`
        : new Set(combined).size !== combined.length
          ? "This list already contains one of these prefixes. Remove duplicate entries."
          : null
  return { prefixes, error }
}
