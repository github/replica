import { z } from "zod"

import { LearningCommandError } from "../../../integrations/learning/run-learning-command/errors.ts"
import { runLearningCommand } from "../../../integrations/learning/run-learning-command/index.ts"
import { LearningExecutionBusyError } from "../../../integrations/postgres/with-learning-execution-lock/errors.ts"
import { withLearningExecutionLock } from "../../../integrations/postgres/with-learning-execution-lock/index.ts"
import { findLearningStore } from "../../learning/find-learning-store/index.ts"
import { learningStoreArguments } from "../../learning/learning-store-arguments/index.ts"

// The extension waits three seconds; ending a slow recall also takes time.
const recallTimeoutMs = 1_500
const recallOutput = z.object({
  text: z.string(),
  memories: z.array(z.object({ id: z.string(), contentDigest: z.string() })),
})

function failure(error: unknown) {
  if (error instanceof LearningCommandError)
    return /^[a-z_]{1,64}$/.test(error.code) ? error.code : "command_failed"
  if (error instanceof LearningExecutionBusyError) return "busy"
  if (error instanceof z.ZodError) return "invalid_output"
  if (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name))
    return "timeout"
  return null
}

/**
 * Recalls the learnings this repository's administrators accepted for a canvas connection's
 * prompt, without the prompt. The store records the recall as a delivery to that connection, so
 * later usage and scoring can refer to it. Returns `off` when the repository has no store, and
 * `unavailable` with a short reason when the store is busy, slow or fails, so the extension can
 * skip learnings for that prompt.
 */
export async function recallCanvasLearnings(input: {
  databaseUrl: string
  learning: {
    cliPath: string
    learningDatabaseUrl?: string
    nodePath: string
    root: string
    staticDirectories: string[]
  }
  repository: { id: string; githubRepositoryId: bigint }
  connectionId: number
}) {
  const { learning, repository } = input
  // One deadline covers finding the store as well as recalling from it.
  const deadline = AbortSignal.timeout(recallTimeoutMs)
  async function recall() {
    const directory = await findLearningStore({
      learningDatabaseUrl: learning.learningDatabaseUrl,
      repositoryId: repository.id,
      root: learning.root,
      staticDirectories: learning.staticDirectories,
    })
    if (!directory) return null
    deadline.throwIfAborted()
    return withLearningExecutionLock({
      databaseUrl: input.databaseUrl,
      protectSessionAuthority: true,
      // A held authority lock means another operation is running; never wait behind it.
      failFast: true,
      signal: deadline,
      run: (signal) =>
        runLearningCommand(
          [
            "recall",
            "--actor",
            `agent:hub-canvas-connection-${input.connectionId}`,
            ...learningStoreArguments({
              directory,
              repositoryId: repository.id,
              repositoryScope: `github.com/repositories/${repository.githubRepositoryId}`,
            }),
          ],
          {
            cliPath: learning.cliPath,
            nodePath: learning.nodePath,
            signal,
            timeoutMs: recallTimeoutMs,
            ...(learning.learningDatabaseUrl
              ? { learningDatabaseUrl: learning.learningDatabaseUrl }
              : {}),
          },
        ),
    })
  }
  try {
    const recalling = recall()
    // Lookups and connections can outlast the deadline; answer on time and let them end behind.
    void recalling.catch(() => {})
    const output = await Promise.race([
      recalling,
      new Promise<never>((_resolve, reject) => {
        if (deadline.aborted) reject(deadline.reason as Error)
        deadline.addEventListener("abort", () => reject(deadline.reason as Error), { once: true })
      }),
    ])
    if (output === null) return { status: "off" } as const
    const { text, memories } = recallOutput.parse(output)
    return {
      status: "ok",
      text: memories.length ? text : "",
      memories: memories.map(({ id, contentDigest }) => ({ id, digest: contentDigest })),
    } as const
  } catch (error) {
    // A busy, slow or failing store means no learnings for this prompt, not a failed prompt.
    const reason = failure(error)
    if (reason) return { status: "unavailable", reason } as const
    throw error
  }
}
