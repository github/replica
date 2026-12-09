/*
 * Asks Azure for a managed certificate on a hostname already added to a Container App, after the
 * wizard has seen its CNAME and TXT records. Returns whether the hostname serves TLS (SniEnabled).
 */
export async function bindManagedCertificate({
  azure,
  app,
  group,
  environmentId,
  hostname,
  consequence,
  warn,
  signal,
}: {
  azure(...args: string[]): Promise<string>
  app: string
  group: string
  environmentId: string
  hostname: string
  // What stays off until the certificate is bound, such as "Hub playback stays off."
  consequence: string
  warn(message: string): void
  signal?: AbortSignal
}): Promise<boolean> {
  const binding = async () => {
    const hosts: unknown = JSON.parse(
      await azure(
        "containerapp",
        "hostname",
        "list",
        "--name",
        app,
        "--resource-group",
        group,
        "--query",
        "[].{name:name,bindingType:bindingType}",
      ),
    )
    return (
      Array.isArray(hosts) ? (hosts as { name?: unknown; bindingType?: unknown }[]) : []
    ).find(({ name }) => name === hostname)?.bindingType
  }
  if ((await binding()) === "SniEnabled") return true
  try {
    await azure(
      "containerapp",
      "hostname",
      "bind",
      "--hostname",
      hostname,
      "--name",
      app,
      "--resource-group",
      group,
      "--environment",
      environmentId,
      "--validation-method",
      "CNAME",
    )
  } catch (error) {
    if (signal?.aborted) throw error
    warn(
      `Azure did not bind ${hostname}: ${error instanceof Error ? error.message : "the request failed."} ${consequence} Check the DNS records and the setup identity's access to the reader, then run Update again.`,
    )
    return false
  }
  if ((await binding()) === "SniEnabled") return true
  warn(
    `Azure accepted ${hostname} but has not bound its certificate yet. ${consequence} Run Update again later.`,
  )
  return false
}
