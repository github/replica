/** Validates the editable prefix list without changing matching rules. */
export function branchExclusionsInput(value: string) {
  const prefixes = value
    .split(/\r?\n/)
    .map((prefix) => prefix.trim())
    .filter(Boolean)
  const error =
    prefixes.length > 50
      ? "Use at most 50 prefixes."
      : prefixes.some((prefix) => prefix.length > 100 || /[\s\p{Cc}]/u.test(prefix))
        ? "Use prefixes of 1-100 characters without spaces or control characters."
        : new Set(prefixes).size !== prefixes.length
          ? "Remove duplicate prefixes."
          : null
  return { prefixes, error }
}
