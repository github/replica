import { expect, it } from "vitest"

import { CommandExecutionError } from "../../../installer/command/index.ts"
import { describeInstallation } from "./index.ts"

const target = { name: "test-hub", subscriptionId: "00000000-0000-0000-0000-000000000001" }

it("reports each section that can be read and names the ones that can't", async () => {
  const runs = Array.from(
    { length: 7 },
    (_, index) => `test-hub/deployments/2026-11-2${index}T00-00-00-000Z-run.json`,
  )
  const azure = async (...args: string[]) => {
    const operation = args.slice(0, 3).join(" ")
    const name = args[args.indexOf("--name") + 1]
    if (operation === "storage blob list") return JSON.stringify(runs)
    if (operation === "storage blob exists") {
      if (name === "test-hub/installation.json") return JSON.stringify({ exists: false })
      throw new CommandExecutionError("AuthorizationPermissionMismatch", false, 1)
    }
    if (
      operation === "storage blob show" &&
      args.includes("{metadata:metadata,lastModified:properties.lastModified}")
    )
      return JSON.stringify({
        metadata: {
          replica_operator: "first@example.com",
          replica_activity: "deployment",
          replica_run: "run-1",
        },
        lastModified: new Date().toISOString(),
      })
    if (operation === "storage blob show" && name === "deployment.lock")
      return JSON.stringify({ status: "locked", state: "leased", duration: "infinite" })
    if (operation === "storage blob show")
      return JSON.stringify({ status: "unlocked", state: "available" })
    throw new Error(`Unexpected ${args.join(" ")}`)
  }

  const report = await describeInstallation({ azure }, target)

  expect(report).toMatch(/Shared inputs: not published/)
  expect(report).toMatch(/Recent runs \(newest first\):/)
  // Only the newest five runs are listed, and an unreadable record is named rather than hidden.
  expect(report.match(/^- /gm)).toHaveLength(5)
  expect(report).toContain("2026-11-26T00-00-00-000Z-run.json could not be read")
  expect(report).not.toContain("2026-11-21T00")
  expect(report).toMatch(/Installation lock: unlocked\./)
  expect(report).toMatch(
    /Release lock: leased \(infinite\).*Holder: first@example\.com; activity: deployment; run run-1/,
  )
  expect(report).toMatch(/Your access: not checked until shared inputs are published/)
})

it("stops when cancelled instead of reporting an unreadable section", async () => {
  const azure = async () => {
    throw new CommandExecutionError("Cancelled", true)
  }

  await expect(describeInstallation({ azure }, target)).rejects.toThrow("Cancelled")
})
