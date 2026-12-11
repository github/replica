const start = "Start dev server"

export const copy = {
  heading: "Open your prototype",
  scanning: "Checking this checkout for running servers...",
  choose: "Choose a server to connect.",
  ready: "No running servers found. Start your prototype here.",
  empty: "No running servers found. Start your development server, then scan again.",
  explicitUrl: "If your server is already running, ask Copilot to open the preview by URL.",
  scan: "Scan again",
  connect: "Connect",
  connectTo: (url: string) => `Connect to ${url}`,
  connecting: "Connecting...",
  start,
  starting: "Starting your prototype...",
  scripts: "Dev server scripts",
  startScript: (invocation: string) => `${start}: ${invocation}`,
  output: "Dev server output",
  servers: "Running servers",
}
