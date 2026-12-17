import { expect, it, vi } from "vitest"

import { chooseSharedInstallation } from "./index.ts"

it("loads an installation named back instead of treating it as the Back choice", async () => {
  const subscriptionId = "00000000-0000-0000-0000-000000000001"
  const run = vi.fn(async (_executable: string, args: string[]) =>
    args[0] === "account"
      ? JSON.stringify([{ id: subscriptionId, name: "Example", state: "Enabled" }])
      : JSON.stringify(["back"]),
  )
  const select = vi.fn(
    async (_message: string, options: { label: string; value: string }[]) => options[0]!.value,
  )

  expect(await chooseSharedInstallation(run, { select, status: vi.fn() })).toEqual({
    name: "back",
    subscriptionId,
  })
})
