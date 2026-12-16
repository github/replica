export class BranchExclusionsError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = "BranchExclusionsError"
    this.status = status
    this.code = code
  }
}
