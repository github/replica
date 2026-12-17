import { CommandExecutionError } from "../index.ts"

const transient =
  /\b(?:ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|EPIPE)\b|timed out|i\/o timeout|TLS handshake timeout|socket hang up|IncompleteRead|connection (?:aborted|reset)|Remote end closed connection|RemoteDisconnected|connection may have been reset|HTTP response was nil|use of closed network connection|temporarily unavailable|TooManyRequests|Too Many Requests|ServiceUnavailable|Service Unavailable|InternalServerError|Internal Server Error|GatewayTimeout|Gateway Timeout|Bad Gateway|status ?(?:code)?[ :=]+(?:429|50[0234])\b/i
// A connection that closed mid-request or mid-response, as Go's HTTP client reports it.
const closed =
  /\b(?:GET|HEAD|PUT|POST|PATCH|DELETE) "https:\/\/[^"\s]+": (?:unexpected )?EOF\b|\bread tcp \S+->\S+: (?:unexpected )?EOF\b/i

// An HTTP status that denies access or reports a conflicting lease, only where a status or error code is reported,
// not in names, URLs, or the line numbers and source of a traceback.
export const deniedStatus =
  /(?:status ?(?:code)?|RESPONSE|HTTP\/[\d.]+)[ :=]*(?:401|403|409)\b|\b(?:401|403|409) \(?(?:Unauthorized|Forbidden|Conflict)\b|(?:status|Code|ErrorCode)[ :='"]*(?:Unauthorized|Forbidden)\b|\((?:Unauthorized|Forbidden)\)/i

// Errors that retrying can't fix, named by their error code rather than by words that can appear anywhere.
const permanent =
  /\b(?:AuthorizationFail(?:ed|ure)|AuthorizationPermissionMismatch|AuthenticationFailed|InvalidAuthentication|AccessDenied|PermissionDenied|LeaseIdMismatch\w*|LeaseAlreadyPresent|ResourceNotFound|ResourceGroupNotFound)\b|permission denied|do not have the required permissions|does not have authorization|prevent_destroy|contains resources|Error acquiring the state lock|Error releasing the state lock|Failed to (?:save|persist) state/i

// Whether a diagnostic reports a network or service failure that may not happen again.
export function networkFailure(text: string): boolean {
  return transient.test(text) || closed.test(text)
}

// Usable details without Terraform's box-drawing margins, or undefined when they are missing or truncated.
function plainDetails(error: CommandExecutionError): string | undefined {
  const details = error.details()
  if (!details || details.includes("Error details truncated after 64 KiB.")) return undefined
  return details
    .split("\n")
    .map((line) => line.replace(/^[\s\u2502\u2575\u2577]+/, ""))
    .join("\n")
}

// Tools wrap long diagnostics across lines, so phrases are matched with their whitespace collapsed.
const collapse = (text: string) => text.replace(/\s+/g, " ").trim()

// Usable details as one line, for checks that span the whole output.
export function flatDetails(error: CommandExecutionError): string | undefined {
  const plain = plainDetails(error)
  return plain === undefined ? undefined : collapse(plain)
}

// Usable details split into one line per reported error.
export function errorBlocks(error: CommandExecutionError): string[] | undefined {
  return plainDetails(error)
    ?.split(/(?:^|\n)Error:/i)
    .map(collapse)
    .filter(Boolean)
}

export function transientFailure(error: unknown): error is CommandExecutionError {
  if (!(error instanceof CommandExecutionError) || error.aborted) return false
  const details = flatDetails(error)
  const errors = errorBlocks(error)
  if (!details || !errors || deniedStatus.test(details) || permanent.test(details)) return false
  return errors.length > 0 && errors.every(networkFailure)
}
