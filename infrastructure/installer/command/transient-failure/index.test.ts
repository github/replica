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
  ["a request closed by the storage service", 'Error: Failed to load state: Get "https://state.blob.core.windows.net/terraform/app.tfstate": EOF'],
  ["a response cut short", "Error: reading blob: read tcp 192.0.2.1:50000->198.51.100.2:443: unexpected EOF"],
  ["an SDK status code", "Error: retrieving blob: StatusCode=503 -- Original Error: autorest/azure: Service returned an error."],
])("accepts %s", (_kind, details) => {
  expect(transientFailure(new CommandExecutionError("Command failed.", false, 1, details))).toBe(true)
})
