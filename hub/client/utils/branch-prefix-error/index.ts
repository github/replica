/** Checks a literal prefix, which may end before a branch name is complete. */
export function branchPrefixError(prefix: string): string | null {
  if (!prefix || prefix.length > 100 || /[\s\p{Cc}]/u.test(prefix))
    return "Use 1-100 characters without spaces or control characters."
  const completed = `${prefix}replica-prefix-check`
  if (
    /^[/-]|\/\/|\.\.|@\{|(?:^|\/)\.|\.lock(?:\/|$)/u.test(completed) ||
    ["~", "^", ":", "?", "*", "[", "\\"].some((character) => prefix.includes(character))
  )
    return "This prefix cannot start a Git branch name. Remove invalid characters or path components."
  return null
}
