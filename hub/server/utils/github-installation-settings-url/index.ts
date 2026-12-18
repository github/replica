export function githubInstallationSettingsUrl(
  value: string | undefined,
  installationId: string,
): string | undefined {
  const url = value ? URL.parse(value) : null
  const path = url?.pathname.match(
    /^\/(?:settings|organizations\/[a-z0-9-]+\/settings)\/installations\/([1-9]\d*)\/?$/i,
  )
  return url &&
    url.protocol === "https:" &&
    url.hostname === "github.com" &&
    !url.username &&
    !url.password &&
    !url.port &&
    !url.search &&
    !url.hash &&
    path?.[1] === installationId
    ? url.href
    : undefined
}
