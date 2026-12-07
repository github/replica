import type { ServerConnection, ServerDiscovery } from "@features/canvas-server-connection/types"

export function fixtureConnection(scenario: string): ServerConnection {
  let starting = false
  const savedPreview = scenario.startsWith("saved-preview-")
    ? "The previous preview at http://127.0.0.1:5180 isn't running in this checkout anymore. Start it again or choose another server."
    : ""

  return {
    async scan() {
      if (scenario === "scanning") return new Promise<ServerDiscovery>(() => {})
      if (scenario === "scan-failed")
        throw new Error(
          "Could not scan for running servers. Check that lsof is installed and can inspect this checkout, then scan again.",
        )
      const servers = [
        "single",
        "multiple",
        "connecting",
        "connect-failed",
        "warnings",
        "saved-preview-server",
      ].includes(scenario)
        ? [{ url: "http://127.0.0.1:5173/", command: "vite", pid: 4321 }]
        : []
      if (scenario === "multiple")
        servers.push({ url: "http://127.0.0.1:4321/", command: "astro", pid: 4322 })
      const scripts = [
        "script",
        "scripts",
        "starting",
        "start-failed",
        "saved-preview-start",
      ].includes(scenario)
        ? [{ id: "dev", invocation: "npm run dev" }]
        : []
      if (scenario === "scripts") scripts.push({ id: "serve", invocation: "npm run serve" })
      return {
        servers,
        warnings: savedPreview
          ? [savedPreview]
          : scenario === "warnings"
            ? ["http://127.0.0.1:4321/ did not return an HTML page (HTTP 503)."]
            : [],
        development: {
          scripts,
          message:
            scenario === "startup-unavailable"
              ? "Dev scripts could not be read. Start the server manually, then scan again."
              : scripts.length
                ? "Starting a script executes repository code, including any pre/post hooks."
                : "No supported development script was found. Start the server manually.",
        },
      }
    },
    status() {
      if (scenario === "status-failed")
        return Promise.reject(new Error("The connection status is unavailable."))
      return Promise.resolve({
        message: savedPreview,
        startup: {
          starting,
          message: "Starting npm run dev...",
          output:
            starting || scenario === "start-failed"
              ? "> welcome-prototype dev\n> vite --host 0.0.0.0\n\nStarting development server..."
              : "",
        },
      })
    },
    async connect() {
      if (scenario === "connecting") return new Promise<void>(() => {})
      if (scenario === "connect-failed")
        throw new Error(
          "Could not connect to that server. Make sure it is running, then scan again.",
        )
    },
    async start() {
      if (scenario === "starting") {
        starting = true
        return new Promise<void>(() => {})
      }
      if (scenario === "start-failed")
        throw new Error(
          "Could not start the dev server. Scan again, then retry or start it manually.",
        )
    },
  }
}
