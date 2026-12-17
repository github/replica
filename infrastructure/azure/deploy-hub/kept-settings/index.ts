type Env = { name?: unknown; value?: unknown }

/*
 * A workflow release copies setup-owned settings from the running Hub before it takes the release
 * lease. Under the lease, the running Hub must still have exactly those values; otherwise setup
 * Update changed them in between, and releasing the copies would undo it.
 */
export function keptSettingsChanged(
  live: Env[] | null | undefined,
  released: Record<string, string> | undefined,
  prefixes: readonly string[],
): string | undefined {
  const owned = (name: string) => prefixes.some((prefix) => name.startsWith(prefix))
  const current = new Map(
    (live ?? []).flatMap(({ name, value }) =>
      typeof name === "string" && typeof value === "string" && owned(name) ? [[name, value]] : [],
    ),
  )
  const expected = Object.entries(released ?? {}).filter(([name]) => owned(name))
  const changed =
    current.size !== expected.length ||
    expected.some(([name, value]) => current.get(name) !== value)
  return changed
    ? `Hub's ${prefixes.join(", ")} settings changed after this release copied them. Nothing was stopped or changed; run the release again.`
    : undefined
}
