import { discoverPrototypeServers } from "../../discover-prototype-servers/index.mjs"
import { createDevServerManager } from "../index.mjs"

export function createManager({ launch } = {}) {
  return createDevServerManager({
    launch,
    store: { lock: (_key, callback) => callback() },
    async discover(directory, options) {
      // A fresh fixture checkout has no running server. The native discovery suite covers
      // that pre-launch scan; here the real scan must identify listeners in the launched job.
      if (!options?.ownedProcesses) return { servers: [], warnings: [] }
      return discoverPrototypeServers(directory, options)
    },
  })
}
