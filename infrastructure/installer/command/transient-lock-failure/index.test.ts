import { expect, it } from "vitest"

import { CommandExecutionError } from "../index.ts"
import { transientLockFailure } from "./index.ts"

const failure = (details: string, aborted = false) =>
  new CommandExecutionError("Apply Terraform changes failed (exit code 1).", aborted, 1, details)

const resetLock = [
  "╷",
  "│ Error: Error acquiring the state lock",
  "│ ",
  "│ Error message: 2 errors occurred:",
  '│ \t* Put "https://state.blob.core.windows.net/terraform/test-hub/private-preview.tfstate?comp=lease": HTTP response was nil; connection may have been reset',
  '│ \t* blob metadata "terraformlockid" was empty',
  "│ ",
  "│ Terraform acquires a state lock to protect the state from being written",
  "│ by multiple users at the same time.",
  "╵",
].join("\n")

it.each([
  ["a reset lease request", resetLock],
  [
    "a wrapped reset in an installation whose name contains a status code",
    [
      "╷",
      "│ Error: Error acquiring the state lock",
      "│ ",
      "│ Error message: 2 errors occurred:",
      '│ \t* Put "https://state.blob.core.windows.net/terraform/team-403/app.tfstate?comp=lease": HTTP',
      "│ response was nil; connection may have been reset",
      "╵",
    ].join("\n"),
  ],
  [
    "an older lock message",
    'Error: Error locking state: Error acquiring the state lock: Put "https://state.blob.core.windows.net/x?comp=lease": EOF',
  ],
])("accepts %s", (_case, details) => {
  expect(transientLockFailure(failure(details))).toBe(true)
})

it.each([
  [
    "a lock held by another run",
    "Error: Error acquiring the state lock\n\nError message: state blob is already locked\nLock Info:\n  ID: 1\n  Operation: OperationTypeApply",
  ],
  [
    "a lease left by an earlier request",
    'Error: Error acquiring the state lock\n\nError message: 2 errors occurred:\n* LeaseAlreadyPresent: There is already a lease present.\n* blob metadata "terraformlockid" was empty',
  ],
  [
    "denied access with a reset",
    "Error: Error acquiring the state lock\n\nError message: StatusCode=403 AuthorizationPermissionMismatch; connection reset",
  ],
  ["a reset outside the lock", "Error: reading resource: connection reset by peer"],
  [
    "a lock failure beside a resource error",
    `${resetLock}\nError: creating Container App: Conflict`,
  ],
  ["a cancelled command", resetLock, true],
  ["truncated details", `${resetLock}\nError details truncated after 64 KiB.`],
] as [string, string, boolean?][])("rejects %s", (_case, details, aborted = false) => {
  expect(transientLockFailure(failure(details, aborted))).toBe(false)
})
