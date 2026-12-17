import { CommandExecutionError } from "../index.ts"
import {
  deniedStatus,
  errorBlocks,
  flatDetails,
  networkFailure,
} from "../transient-failure/index.ts"

// Terraform could not reach state storage while taking its state lock, so it read and changed nothing.
// A lock held by someone else, denied access or any other error is not transient; -lock-timeout already waits for a held lock.
export function transientLockFailure(error: unknown): error is CommandExecutionError {
  if (!(error instanceof CommandExecutionError) || error.aborted) return false
  const details = flatDetails(error)
  const errors = errorBlocks(error)
  if (
    !details ||
    !errors ||
    deniedStatus.test(details) ||
    /Lock Info:|LeaseAlreadyPresent|already a lease present|AuthorizationFail(?:ed|ure)|AuthorizationPermissionMismatch|AuthenticationFailed|Forbidden|Unauthorized/i.test(
      details,
    )
  )
    return false
  return (
    errors.length > 0 &&
    errors.every(
      (part) =>
        /^Error (?:locking state: Error )?acquiring the state lock\b/i.test(part) &&
        networkFailure(part),
    )
  )
}
