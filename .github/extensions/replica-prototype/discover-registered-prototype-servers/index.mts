import { lstat, readFile, readdir } from "node:fs/promises"
import path from "node:path"

import type { PrototypeServers } from "../discover-prototype-servers/index.mjs"
import { readErrorCode } from "../read-error-code/index.mjs"

const registrationName =
  /^\d{13}-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/
const maxRegistrations = 32
export const INVALID_PREVIEW_REGISTRATIONS =
  "Some preview registrations were invalid. Restart the dev server if it is missing."
export const PREVIEW_REGISTRATION_LIMIT = "Only the newest preview registrations were checked."

export async function discoverRegisteredPrototypeServers(
  root: string,
  request: typeof globalThis.fetch,
): Promise<PrototypeServers> {
  const replica = path.join(root, ".replica")
  const directory = path.join(replica, "preview-v1")
  let names
  try {
    for (const folder of [replica, directory]) {
      if (!(await lstat(folder)).isDirectory())
        return { servers: [], warnings: [INVALID_PREVIEW_REGISTRATIONS] }
    }
    names = (await readdir(directory))
      .filter((name) => registrationName.test(name))
      .sort()
      .reverse()
  } catch (error) {
    if (readErrorCode(error) === "ENOENT") return { servers: [], warnings: [] }
    throw error
  }

  const entries = await Promise.all(
    names.slice(0, maxRegistrations).map(async (name) => {
      const file = path.join(directory, name)
      const id = registrationName.exec(name)?.[1]
      let value: unknown
      try {
        const info = await lstat(file)
        if (!info.isFile() || info.size > 4096) return { invalid: true }
        value = JSON.parse(await readFile(file, "utf8"))
      } catch (error) {
        if (readErrorCode(error) === "ENOENT") return {}
        if (error instanceof SyntaxError) return { invalid: true }
        throw error
      }
      if (
        !id ||
        typeof value !== "object" ||
        value === null ||
        !("pid" in value) ||
        typeof value.pid !== "number" ||
        !Number.isSafeInteger(value.pid) ||
        value.pid <= 0 ||
        !("url" in value) ||
        typeof value.url !== "string" ||
        !/^https?:\/\/(?:127\.0\.0\.1|\[::1\]):\d{1,5}\//.test(value.url)
      )
        return { invalid: true }
      const url = URL.parse(value.url)
      if (!url || url.search || url.hash) return { invalid: true }

      let response
      try {
        response = await request(new URL("/__replica/preview/v1", url), {
          signal: AbortSignal.timeout(2000),
          redirect: "manual",
        })
      } catch {
        // A server can exit without removing its record. Its URL alone proves nothing.
        return {}
      }
      await response.body?.cancel()
      if (response.status !== 204 || response.headers.get("X-Replica-Preview") !== id) return {}
      return { server: { url: url.href, pid: value.pid, command: "vite", directory: root } }
    }),
  )

  const warnings = []
  if (entries.some((entry) => entry.invalid)) warnings.push(INVALID_PREVIEW_REGISTRATIONS)
  if (names.length > maxRegistrations) warnings.push(PREVIEW_REGISTRATION_LIMIT)
  return { servers: entries.flatMap((entry) => (entry.server ? [entry.server] : [])), warnings }
}
