const identity = "[1-9][0-9]{0,18}"
const maximumId = 9_223_372_036_854_775_807n

export function privatePreviewAddress(repositoryId: string, runId: string) {
  const valid = new RegExp(`^${identity}$`)
  if (
    !valid.test(repositoryId) ||
    !valid.test(runId) ||
    BigInt(repositoryId) > maximumId ||
    BigInt(runId) > maximumId
  ) {
    return null
  }
  const key = `${repositoryId}/${runId}`
  return {
    repositoryId,
    runId,
    mount: `/previews/github/${key}/`,
    // Build files and start pages cannot use this segment, so it stays inside the mount's cookies.
    reuse: `/previews/github/${key}/.replica-internal/reuse`,
    launch: `/api/private-preview/launch/${key}`,
    launchReturn: `/api/private-preview/launch/${key}/return`,
    // The inline shell path is followed by the exact Build ID.
    inline: `/api/private-preview/inline/${key}`,
    begin: `/__replica/begin/${key}`,
    exchange: `/__replica/exchange/${key}`,
  }
}

export type PrivatePreviewAddress = NonNullable<ReturnType<typeof privatePreviewAddress>>
