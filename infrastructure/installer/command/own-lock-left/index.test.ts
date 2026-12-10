import { expect, it } from "vitest"

import { CommandExecutionError } from "../index.ts"
import { ownLockLeft, stateBlob } from "./index.ts"

const id = "6b2c1e4f-2a3b-4c5d-8e9f-0a1b2c3d4e5f"
const failure = (details: string) =>
  new CommandExecutionError("Plan Terraform changes failed (exit code 1).", false, 1, details)
const unlockReset = (
  lockInfo = `Lock Info:\n│   ID:        ${id}\n│   Path:      terraform/hub/private-preview.tfstate\n│   Operation: OperationTypePlan`,
) =>
  [
    "╷",
    "│ Error: Error releasing the state lock",
    "│ ",
    '│ Error message: Delete "https://state.blob.core.windows.net/terraform/hub/private-preview.tfstate?comp=lease": HTTP response was nil; connection may have been reset',
    `│ ${lockInfo}`,
    "│ ",
    "│ Terraform acquired a lock on the state for you, but encountered an error",
    "│ when attempting to release the lock. You may have to force-unlock this state",
    "│ in order to use it again.",
    "╵",
  ].join("\n")

it("returns the lock ID when storage reset the connection while Terraform released its own lock", () => {
  expect(ownLockLeft(failure(unlockReset()))).toBe(id)
})

it.each([
  ["an unlock error without the lock's ID", unlockReset("")],
  [
    "an unlock error refused by storage",
    unlockReset().replace(
      "HTTP response was nil; connection may have been reset",
      "StatusCode=409 LeaseIdMismatchWithLeaseOperation",
    ),
  ],
  ["an unlock error beside a plan error", `${unlockReset()}\nError: Unsupported argument`],
  [
    "a lock held by another run",
    `Error: Error acquiring the state lock\n\nLock Info:\n  ID: ${id}`,
  ],
])("returns nothing for %s", (_case, details) => {
  expect(ownLockLeft(failure(details))).toBeUndefined()
})

it("reads the state blob from a backend file", () => {
  expect(
    stateBlob(
      'resource_group_name = "state"\nstorage_account_name = "replicastate1a2b"\ncontainer_name = "terraform"\nkey = "hub/app.tfstate"\nuse_azuread_auth = true\n',
    ),
  ).toEqual({ account: "replicastate1a2b", container: "terraform", key: "hub/app.tfstate" })
})
