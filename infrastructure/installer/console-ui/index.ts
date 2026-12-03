import { createInterface } from "node:readline/promises"

import type { InstallerUI } from "../types.ts"

// Plain line-based prompts for short one-off commands; unattended use leaves select undefined, like other unattended runs.
export function consoleUI(interactive: boolean): InstallerUI {
  const ask = async (question: string) => {
    const prompt = createInterface({ input: process.stdin, output: process.stdout })
    try {
      return (await prompt.question(question)).trim()
    } finally {
      prompt.close()
    }
  }
  return {
    status: (message) => console.log(message),
    notice: (_level, message) => console.log(message),
    confirm: async (message) => interactive && /^y(es)?$/i.test(await ask(`${message} [y/N] `)),
    wait: async (message) => {
      throw new Error(message)
    },
    ...(interactive
      ? {
          async select(message: string, options: { label: string; value: string }[]) {
            console.log(message)
            options.forEach(({ label }, index) => console.log(`  ${index + 1}. ${label}`))
            const choice = options[Number(await ask("Choose a number: ")) - 1]
            return choice?.value ?? options.at(-1)!.value
          },
        }
      : {}),
  }
}
