export type ImprovementNoteErrorCode = "conflict" | "invalid" | "not_found" | "unauthorized"

export class ImprovementNoteError extends Error {
  readonly code: ImprovementNoteErrorCode

  constructor(code: ImprovementNoteErrorCode, message: string) {
    super(message)
    this.name = "ImprovementNoteError"
    this.code = code
  }
}
