export type ServerDiscovery = {
  servers: { url: string; command: string; pid: number }[]
  warnings: string[]
  development?: { scripts: { id: string; invocation: string }[]; message: string }
}

export type ServerStatus = {
  message: string
  startup?: { starting: boolean; message: string; output: string }
}

export type ServerConnection = {
  scan: (signal: AbortSignal) => Promise<ServerDiscovery>
  status: (signal: AbortSignal) => Promise<ServerStatus>
  connect: (url: string) => Promise<void>
  start: (script: string) => Promise<void>
}
