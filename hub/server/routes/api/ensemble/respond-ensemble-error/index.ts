import type { Response } from "express"

import { EnsembleError } from "../../../../domains/ensemble/errors.ts"
import type { EnsembleErrorCode } from "../../../../domains/ensemble/errors.ts"

const statuses: Record<EnsembleErrorCode, number> = {
  session_not_found: 404,
  artifact_not_found: 404,
  session_closed: 409,
  stale_content: 409,
  stale_basis: 409,
  nothing_accepted: 409,
  merge_conflict: 409,
  concurrent_change: 409,
  human_required: 403,
  invalid_decision: 422,
}

/** Sends an expected Ensemble failure as JSON. Returns false for any other error. */
export function respondEnsembleError(response: Response, error: unknown) {
  if (!(error instanceof EnsembleError)) return false
  response.status(statuses[error.code]).json({ code: error.code, error: error.message })
  return true
}
