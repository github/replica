import type { CanvasTemplateCatalog } from "../../../server/routes/api/canvas/contracts"

export type CreationInput = {
  brief: string
  templateId: string
  details: { change: string; audience: string; outcome: string }
}

export type CreationCatalog =
  | { kind: "loading" }
  | { kind: "disconnected"; message?: string }
  | { kind: "failed"; message: string }
  | { kind: "ready"; data: CanvasTemplateCatalog }

export type CreationProps = {
  catalog: CreationCatalog
  busy: boolean
  sent: boolean
  error: string
  onSubmit: (input: CreationInput) => Promise<void>
  onChange: () => void
  onRetry: () => void
  onConnect: () => void
}
