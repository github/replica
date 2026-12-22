import type { createImprovementNotes } from "../../../.github/extensions/replica-prototype/improvement-notes/index.mjs"

type ImprovementNotesArguments = Parameters<typeof createImprovementNotes>

export function withCanvasServer(
  options: {
    name: string
    controls?: Record<string, unknown>
    route?: string
    creationOnly?: boolean
    checkout?: {
      workspace: string
      repository: string
      hubOrigin: string
      sessionDirectory: string
    }
  } & (
    | { prototypeHtml: string; prototypeFiles?: never }
    | { prototypeFiles: Record<string, string>; prototypeHtml?: never }
  ),
  run: (fixture: {
    canvas: { url: string }
    context: ReturnType<ImprovementNotesArguments[0]>
    session: ImprovementNotesArguments[1]
    dispatched: readonly { prompt: string }[]
    directory: string
    workspace: string
    showCreation: () => Promise<void>
  }) => Promise<void>,
): Promise<void>
