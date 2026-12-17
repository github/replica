export function withCanvasServer(
  options: { name: string; prototypeHtml: string; route?: string },
  run: (fixture: {
    canvas: { url: string }
    dispatched: readonly { prompt: string }[]
    workspace: string
  }) => Promise<void>,
): Promise<void>
