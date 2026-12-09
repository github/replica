import { expect, it } from "vitest"

import { CommandExecutionError } from "../index.ts"
import { transientFailure } from "./index.ts"

it("accepts multiple diagnostic blocks only when every error is transient", () => {
  const error = new CommandExecutionError(
    "Terraform read failed.",
    false,
    1,
    "╷\n│ Error: reading resource: ECONNRESET\n╵\n╷\n│ Error: Gateway Timeout\n╵",
  )

  expect(transientFailure(error)).toBe(true)
})

it("rejects a permanent diagnostic beside an otherwise transient error", () => {
  const error = new CommandExecutionError(
    "Terraform read failed.",
    false,
    1,
    "╷\n│ Error: reading resource: ECONNRESET\n╵\n╷\n│ Error: Unsupported argument\n╵",
  )

  expect(transientFailure(error)).toBe(false)
})

it.each([
  ["authorization", "(AuthorizationFailed) Request was denied."],
  ["permission", "Permission denied."],
  ["authentication", "(AuthenticationFailed) Credentials were rejected."],
  ["lease", "(LeaseIdMismatchWithBlobOperation) The lease ID does not match."],
  ["state lock", "Error acquiring the state lock."],
  ["state save", "Failed to save state."],
  ["not found", "(ResourceNotFound) Resource was not found."],
  ["deletion protection", "Resource has lifecycle.prevent_destroy set."],
  ["nonempty resource group", "Cannot delete resource group because it contains resources."],
])("rejects a %s failure even when it also reports a network timeout", (_kind, diagnostic) => {
  const error = new CommandExecutionError(
    "Command failed.",
    false,
    1,
    `${diagnostic}\nThe upstream connection timed out.`,
  )

  expect(transientFailure(error)).toBe(false)
})

it.each([
  [
    "a request closed by the storage service",
    'Error: Failed to load state: Get "https://state.blob.core.windows.net/terraform/app.tfstate": EOF',
  ],
  [
    "a response cut short",
    "Error: reading blob: read tcp 192.0.2.1:50000->198.51.100.2:443: unexpected EOF",
  ],
  [
    "an SDK status code",
    "Error: retrieving blob: StatusCode=503 -- Original Error: autorest/azure: Service returned an error.",
  ],
])("accepts %s", (_kind, details) => {
  expect(transientFailure(new CommandExecutionError("Command failed.", false, 1, details))).toBe(
    true,
  )
})

// Shaped like the Azure CLI's output when a pooled connection was dropped: the traceback's line numbers and
// source include 401, 403 and Forbidden, which must not read as an access failure.
const droppedConnection = [
  "ERROR: The command failed with an unexpected error. Here is the traceback:",
  "('Connection aborted.', RemoteDisconnected('Remote end closed connection without response'))",
  "Traceback (most recent call last):",
  '  File "/opt/az/lib/python3.12/site-packages/urllib3/connectionpool.py", line 787, in urlopen',
  "    response = self._make_request(",
  '  File "/opt/az/lib/python3.12/site-packages/urllib3/connectionpool.py", line 534, in _make_request',
  "    response = conn.getresponse()",
  '  File "/opt/az/lib/python3.12/http/client.py", line 1403, in getresponse',
  "    response.begin()",
  '  File "/opt/az/lib/python3.12/http/client.py", line 403, in _read_status',
  '    raise RemoteDisconnected("Remote end closed connection without"',
  "http.client.RemoteDisconnected: Remote end closed connection without response",
  '  File "/opt/az/lib/python3.12/site-packages/azure/core/pipeline/policies/_authentication.py", line 401, in send',
  "    if response.http_response.status_code == 401:  # Unauthorized, Forbidden handled below",
  "requests.exceptions.ConnectionError: ('Connection aborted.', RemoteDisconnected('Remote end closed connection without response'))",
  "To check existing issues, please visit: https://github.com/Azure/azure-cli/issues",
].join("\n")

it("accepts a dropped connection whose traceback mentions 401, 403 and Forbidden", () => {
  expect(
    transientFailure(
      new CommandExecutionError(
        "Inspect the deployed Hub app failed (exit code 1).",
        false,
        1,
        droppedConnection,
      ),
    ),
  ).toBe(true)
})

it.each([
  ["a 403 status", "ERROR: Operation returned an invalid status 'Forbidden'\nConnection aborted."],
  [
    "a Forbidden error code",
    "ERROR: (Forbidden) Access to the resource is forbidden.\nConnection aborted.",
  ],
  ["an HTTP 401 response", "ERROR: Status code: 401, connection reset"],
])("still rejects %s beside a network error", (_kind, details) => {
  expect(transientFailure(new CommandExecutionError("Command failed.", false, 1, details))).toBe(
    false,
  )
})
