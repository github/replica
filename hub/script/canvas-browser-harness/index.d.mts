export function withCanvasServer(
  options: {
    name: string
    prototypeHtml: string
    controls?: Record<string, unknown>
    route?: string
    checkout?: {
      workspace: string
      repository: string
      hubOrigin: string
      sessionDirectory: string
    }
  },
  run: (fixture: {
    canvas: { url: string }
    dispatched: readonly { prompt: string }[]
    workspace: string
  }) => Promise<void>,
): Promise<void>
