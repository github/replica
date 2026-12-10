import { expect, it, vi } from "vitest"

import type { AzureInstallation } from "../types.ts"
import { registerProviders } from "./index.ts"

function context(states: string[], register: () => Promise<string> = async () => "") {
  const calls: string[][] = []
  const azure = vi.fn(async (...args: string[]) => {
    calls.push(args)
    if (args[1] === "register") return register()
    return JSON.stringify({ registrationState: states.shift() ?? "Registered" })
  })
  const ui = { status: vi.fn(), confirm: vi.fn(), wait: vi.fn(async () => {}) }
  const config = {
    azure: { subscriptionId: "00000000-0000-0000-0000-000000000001" },
  } as AzureInstallation["config"]
  return { calls, azure, ui, config }
}

it("starts registration without waiting on it and polls its state with separate reads", async () => {
  const test = context(["NotRegistered", "Registering", "Registering", "Registered"])

  await registerProviders(test, ["Microsoft.App"], { pollDelays: [0] })

  expect(test.calls.map((args) => args[1])).toEqual(["show", "register", "show", "show", "show"])
  expect(test.calls.flat()).not.toContain("--wait")
  expect(test.ui.wait).not.toHaveBeenCalled()
})

it("asks an administrator when registration is refused, then rechecks", async () => {
  const test = context(["NotRegistered", "Registered"], async () => {
    throw new Error("AuthorizationFailed")
  })

  await registerProviders(test, ["Microsoft.App"], { pollDelays: [0] })

  expect(test.ui.wait).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining("An administrator must register Microsoft.App"),
  )
})

it("asks to recheck, without registering again, when registration is still running after the timeout", async () => {
  const test = context(["Registering", "Registered"])

  await registerProviders(test, ["Microsoft.App"], { pollDelays: [0], timeout: 0 })

  expect(test.ui.wait).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining("has not finished registering"),
  )
  expect(test.calls.filter((args) => args[1] === "register")).toHaveLength(0)
})
