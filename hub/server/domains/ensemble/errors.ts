export type EnsembleErrorCode =
  | "session_not_found"
  | "artifact_not_found"
  | "session_closed"
  | "stale_content"
  | "stale_basis"
  | "nothing_accepted"
  | "merge_conflict"
  | "concurrent_change"
  | "human_required"
  | "invalid_decision"

/** An expected Ensemble failure. Routes translate the code into an HTTP response. */
export class EnsembleError extends Error {
  readonly code: EnsembleErrorCode

  constructor(code: EnsembleErrorCode, message: string) {
    super(message)
    this.name = "EnsembleError"
    this.code = code
  }
}
