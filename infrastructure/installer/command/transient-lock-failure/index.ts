import { CommandExecutionError } from "../index.ts"
import { errorBlocks, networkFailure } from "../transient-failure/index.ts"

// Terraform could not reach state storage while taking its state lock, so it read and changed nothing.
// A lock held by someone else, denied access or any other error is not transient; -lock-timeout already waits for a held lock.
export function transientLockFailure(error: unknown): error is CommandExecutionError {
  if (!(error instanceof CommandExecutionError) || error.aborted) return false
  const errors = errorBlocks(error)
  if (
    !errors ||
    /Lock Info:|LeaseAlreadyPresent|already a lease present|AuthorizationFail(?:ed|ure)|AuthorizationPermissionMismatch|AuthenticationFailed|Forbidden|Unauthorized|\b(?:401|403|409)\b/i.test(
      error.details()!,
    )
  )
    return false
  return (
    errors.length > 0 &&
    errors.every((part) => /^\s*Error (?:locking state: Error )?acquiring the state lock\b/i.test(part) && networkFailure(part))
  )
}
