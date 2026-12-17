import { setTimeout as delay } from "node:timers/promises"

import type { AzureInstallation } from "../types.ts"

// Registers each resource provider without holding a request open until Azure finishes, then polls its state with
// short separate reads. Registration usually takes a few minutes.
export async function registerProviders(
  { azure, ui, config, signal }: Pick<AzureInstallation, "azure" | "ui" | "config" | "signal">,
  namespaces: readonly string[],
  {
    pollDelays = [5_000, 10_000, 15_000],
    timeout = 600_000,
  }: { pollDelays?: readonly number[]; timeout?: number } = {},
): Promise<void> {
  const state = async (namespace: string) =>
    (
      JSON.parse(await azure("provider", "show", "--namespace", namespace)) as {
        registrationState: string
      }
    ).registrationState
  for (const namespace of namespaces) {
    ui.status(`Checking Azure provider ${namespace}`)
    while (true) {
      let current = await state(namespace)
      if (current === "Registered") break
      if (current !== "Registering")
        try {
          await azure("provider", "register", "--namespace", namespace)
        } catch {
          await ui.wait(
            `An administrator must register ${namespace} in subscription ${config.azure.subscriptionId}. Complete that action, then continue to recheck.`,
          )
          continue
        }
      ui.status(`Waiting for Azure to register provider ${namespace}`)
      const deadline = performance.now() + timeout
      for (let poll = 0; current !== "Registered" && performance.now() < deadline; poll++) {
        await delay(
          pollDelays[Math.min(poll, pollDelays.length - 1)]!,
          undefined,
          signal && { signal },
        )
        current = await state(namespace)
      }
      if (current === "Registered") break
      await ui.wait(
        `Azure has not finished registering ${namespace} in subscription ${config.azure.subscriptionId} after ${timeout / 60_000} minutes. Continue to recheck.`,
      )
    }
  }
}
