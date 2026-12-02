import { Client } from "pg"

import { DecisionModelBudgetBusyError } from "./errors.ts"

/**
 * Holds one repository's decision budget lock for a long-running Build evaluation.
 * Transactions that reserve credits or change settings take the same key with
 * `tryLockDecisionModelBudget()`. The namespace is separate from the Hub-wide
 * locks in 1919242348; a hashtext collision between repositories only reports busy.
 */
export async function withDecisionModelBudgetLock<T>(input: {
  databaseUrl: string
  repositoryId: string
  run: (signal: AbortSignal) => Promise<T>
}) {
  const client = new Client({
    connectionString: input.databaseUrl,
    connectionTimeoutMillis: 5_000,
  })
  const controller = new AbortController()
  let rejectConnection!: (error: Error) => void
  const connectionFailed = new Promise<never>((_resolve, reject) => {
    rejectConnection = reject
  })
  void connectionFailed.catch(() => {})
  client.on("error", () => {
    const error = new Error("Hub lost its decision-model budget lock connection.")
    controller.abort(error)
    rejectConnection(error)
  })
  let running: Promise<T> | undefined
  try {
    await client.connect()
    const result = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(1919242349, hashtext(($1::uuid)::text)) AS locked",
      [input.repositoryId],
    )
    if (!result.rows[0]?.locked) throw new DecisionModelBudgetBusyError()
    running = input.run(controller.signal)
    return await Promise.race([running, connectionFailed])
  } finally {
    controller.abort()
    try {
      // Wait for the runtime to stop without replacing the error the race already chose.
      await running?.catch(() => {})
    } finally {
      await client.end()
    }
  }
}
