import type {
  ServerConnection,
  ServerDiscovery,
  ServerStatus,
} from "@features/canvas-server-connection/types"
import { request } from "@utils/prototype-canvas-request"

export function requestConnection(token: string): ServerConnection {
  return {
    scan: (signal) => request<ServerDiscovery>("/api/servers", token, { signal }),
    status: (signal) => request<ServerStatus>("/api/server/status", token, { signal }),
    async connect(url) {
      await request("/api/server/connect", token, {
        method: "POST",
        body: JSON.stringify({ url }),
      })
    },
    async start(script) {
      await request("/api/server/start", token, {
        method: "POST",
        body: JSON.stringify({ script }),
      })
    },
  }
}
