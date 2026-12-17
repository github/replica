export type PublicSharingErrorCode =
  | "disabled"
  | "forbidden"
  | "invalid_expiration"
  | "invalid_label"
  | "invalid_password"
  | "not_found"
  | "not_signed_in"
  | "password_required"
  | "policy_changed"
  | "state_changed"
  | "unavailable_build"

export class PublicSharingError extends Error {
  readonly code: PublicSharingErrorCode

  constructor(code: PublicSharingErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

export class PublicSharingConfigurationError extends Error {}

export type PublicShareExportFailure =
  | "ineligible-build"
  | "invalid-package"
  | "source-missing"
  | "source-mismatch"
  | "source-unavailable"
  | "destination-conflict"
  | "destination-unavailable"

/** A safe export failure reason; the permanent ones fail the link instead of retrying. */
export class PublicShareExportError extends Error {
  readonly reason: PublicShareExportFailure

  constructor(reason: PublicShareExportFailure) {
    super(`Public share export failed: ${reason}.`)
    this.reason = reason
  }

  get permanent() {
    return !["source-unavailable", "destination-unavailable"].includes(this.reason)
  }
}
