import { lstat, readFile, readdir } from "node:fs/promises"
import path from "node:path"

import type { PrototypeServer } from "../discover-prototype-servers/index.mjs"
import { readErrorCode } from "../read-error-code/index.mjs"

const registrationName =
  /^\d{13}-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/
const maxRegistrations = 32
const invalidRegistrations =
  "Some preview registrations could not be read or did not match this checkout. Restart the dev server if it is missing."

type RegisteredPrototypeServer = { id: string; server: PrototypeServer }

export async function discoverRegisteredPrototypeServers(
  root: string,
  request: typeof globalThis.fetch,
): Promise<{ registrations: RegisteredPrototypeServer[]; warnings: string[] }> {
  const replica = path.join(root, ".replica")
  const directory = path.join(replica, "preview-v1")
  let names: string[]
  try {
    for (const folder of [replica, directory]) {
      if (!(await lstat(folder)).isDirectory())
        return { registrations: [], warnings: [invalidRegistrations] }
    }
    names = (await readdir(directory))
      .filter((name) => registrationName.test(name))
      .sort()
      .reverse()
  } catch (error) {
    const code = readErrorCode(error)
    if (code === "ENOENT") return { registrations: [], warnings: [] }
    if (code === "EACCES" || code === "EPERM" || code === "ENOTDIR")
      return { registrations: [], warnings: [invalidRegistrations] }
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
        const code = readErrorCode(error)
        if (code === "ENOENT") return {}
        if (error instanceof SyntaxError || code === "EACCES" || code === "EPERM")
          return { invalid: true }
        throw error
      }

      if (
        !id ||
        typeof value !== "object" ||
        value === null ||
        !("directory" in value) ||
        value.directory !== root ||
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
      if (!url || url.port === "0" || url.search || url.hash) return { invalid: true }

      if ((await readPreviewRegistrationId(url, request)) !== id) return {}
      return {
        registration: {
          id,
          server: { url: url.href, pid: value.pid, command: "vite", directory: root },
        },
      }
    }),
  )

  const warnings = []
  if (entries.some((entry) => entry.invalid)) warnings.push(invalidRegistrations)
  if (names.length > maxRegistrations)
    warnings.push("Only the newest preview registrations were checked.")
  return {
    registrations: entries.flatMap(({ registration }) => (registration ? [registration] : [])),
    warnings,
  }
}

export async function readPreviewRegistrationId(url: URL, request: typeof globalThis.fetch) {
  let response
  try {
    response = await request(new URL("/__replica/preview/v1", url), {
      signal: AbortSignal.timeout(2000),
      redirect: "manual",
    })
  } catch (error) {
    if (
      error instanceof TypeError ||
      (error instanceof DOMException && error.name === "TimeoutError")
    )
      return null
    throw error
  }
  await response.body?.cancel()
  return response.status === 204 ? response.headers.get("X-Replica-Preview") : null
}
