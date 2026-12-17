import { CommandExecutionError } from "../../../installer/command/index.ts"
import { deniedStatus, networkFailure } from "../../../installer/command/transient-failure/index.ts"

// Docker built the image but lost its connection while pushing it, for example through a desktop proxy.
// Every error Docker reports must be that push failure; build, sign-in and registry permission errors are not transient.
export function transientPushFailure(error: unknown): error is CommandExecutionError {
  if (!(error instanceof CommandExecutionError) || error.aborted) return false
  const details = error.details()
  if (
    !details ||
    deniedStatus.test(details) ||
    /unauthorized|authentication required|denied|insufficient_scope|forbidden|manifest invalid|blob unknown|name unknown/i.test(
      details,
    )
  )
    return false
  const errors = details.split("\n").filter((line) => /(?:^|\s)ERROR:/.test(line))
  return (
    errors.length > 0 &&
    errors.every((line) => /failed to push\b/i.test(line) && networkFailure(line))
  )
}
