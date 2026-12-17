import { expect, it } from "vitest"

import { CommandExecutionError } from "../../../installer/command/index.ts"
import { transientPushFailure } from "./index.ts"

const failure = (details: string, aborted = false) =>
  new CommandExecutionError(
    "Build and publish the Hub image failed (exit code 1).",
    aborted,
    1,
    details,
  )
const target = "registry.azurecr.io/replica-hub:abc"

it.each([
  [
    "a proxy connection closed during the push",
    `#15 exporting to image\n#15 pushing layers 2.1s done\n#15 ERROR: failed to push ${target}: failed to do request: Head "https://registry.azurecr.io/v2/replica-hub/blobs/sha256:1": proxyconnect tcp: dial tcp 192.0.2.1:3128: use of closed network connection\nERROR: failed to solve: failed to push ${target}: failed to do request: Head "https://registry.azurecr.io/v2/replica-hub/blobs/sha256:1": proxyconnect tcp: dial tcp 192.0.2.1:3128: use of closed network connection`,
  ],
  [
    "a reset upload",
    `ERROR: failed to solve: failed to push ${target}: write tcp 192.0.2.1:50000->198.51.100.2:443: write: connection reset by peer`,
  ],
])("accepts %s", (_case, details) => {
  expect(transientPushFailure(failure(details))).toBe(true)
})

it.each([
  [
    "a denied push",
    `ERROR: failed to solve: failed to push ${target}: unexpected status from HEAD request: 401 Unauthorized; connection reset`,
  ],
  [
    "a failed build step",
    'ERROR: failed to solve: process "/bin/sh -c npm ci" did not complete successfully: exit code: 1\nnpm error code ECONNRESET',
  ],
  [
    "a push rejected by the registry",
    `ERROR: failed to solve: failed to push ${target}: manifest invalid`,
  ],
  ["output without a Docker error", "connection reset by peer"],
  ["a cancelled push", `ERROR: failed to push ${target}: connection reset by peer`, true],
] as [string, string, boolean?][])("rejects %s", (_case, details, aborted = false) => {
  expect(transientPushFailure(failure(details, aborted))).toBe(false)
})
