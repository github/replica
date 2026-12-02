import { access, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import { runLearningCommand } from "../../../integrations/learning/run-learning-command/index.ts"
import { LearningCommandError } from "../../../integrations/learning/run-learning-command/errors.ts"
import { LearningExecutionBusyError } from "../../../integrations/postgres/with-learning-execution-lock/errors.ts"
import { validatePrivateStorageRoot } from "../../../utils/validate-private-storage-root/index.ts"
import { learningStoreArguments } from "../../learning/learning-store-arguments/index.ts"
import {
  pickAndPolishNoteBatches,
  type SubmittedNote,
} from "../pick-and-polish-note-batches/index.ts"

const agentErrorCodes = new Set([
  "conflict",
  "invalid_input",
  "invalid_transition",
  "grant_inactive",
  "not_found",
  "unsupported",
])
const LEARNING_ID = /^mem_[0-9a-f]{24}$/

interface LearningSettings {
  applicationRoot?: string
  cliPath: string
  learningDatabaseUrl?: string
  nodePath: string
  root: string
  staticDirectories: string[]
}

interface Screenshot {
  data?: unknown
  file?: unknown
}

interface StoredLearning {
  record: { id: string; state: string }
  status: { recallEligible: boolean }
  withheld: boolean
}

interface NoteImportSummary {
  sessionId: string
  episodeId: string
  addedEpisodes: number
  addedEvents: number
  skippedMessages: number
}

/** Writes private text to a file only this process can read, and removes it afterwards. */
async function withPrivateFile<T>(content: string, operation: (file: string) => Promise<T>) {
  const folder = await mkdtemp(join(tmpdir(), "replica-agent-"))
  try {
    const file = join(folder, "input")
    await writeFile(file, content, { mode: 0o600 })
    return await operation(file)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

/**
 * Answers one agent's learning tools for one repository by running the replica-learning
 * command, the same way the Learnings page does. Each call names the connection as the
 * agent, so records show which connection received or used guidance.
 */
export function createLearningMcpBackend(input: {
  confirmAccess(): Promise<boolean>
  connectionId: string
  learning: LearningSettings
  learningsUrl: string
  notes?: {
    user: string
    grantId(): Promise<string | null>
    received(receiptIds: string[]): Promise<void>
  }
  repository: { id: string; githubRepositoryId: bigint }
  requestScore?(commitSha: string): Promise<void>
  screenshots?: {
    grantId(): Promise<string | null>
    save(input: { grantId: string; bytes: Uint8Array }): Promise<void>
  }
  serialize<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T>
  toAgentError: (code: string, message: string) => Error
}) {
  const { learning, repository, toAgentError } = input
  const actor = `agent:hub-connection-${input.connectionId}`

  // Preserve public codes but hide internal LearningCommandError details.
  function safeLearningCommandError(error: unknown) {
    if (!(error instanceof LearningCommandError)) return error
    const safeCode = agentErrorCodes.has(error.code)
    return toAgentError(
      safeCode ? error.code : "internal_error",
      safeCode ? error.message : "Learning command failed.",
    )
  }

  function safeLearningError(error: unknown) {
    if (error instanceof LearningExecutionBusyError)
      return toAgentError("busy", "Another learning operation is still running. Try again.")
    return safeLearningCommandError(error)
  }

  async function storeDirectory() {
    const applicationRoot = learning.applicationRoot ?? process.cwd()
    const directory = await validatePrivateStorageRoot(
      resolve(learning.root, "repositories", repository.id),
      {
        applicationRoot,
        excludedDirectories: learning.staticDirectories,
        name: "REPLICA_LEARNING_ROOT",
        publicRoot: resolve(applicationRoot, "public"),
      },
    )
    if (learning.learningDatabaseUrl) return directory
    try {
      await access(resolve(directory, "config.json"))
      return directory
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
      return null
    }
  }

  /** Do not return private results to a connection revoked during the operation. */
  async function withConfirmedAccess<T>(operation: () => Promise<T>) {
    async function confirm() {
      if (!(await input.confirmAccess()))
        throw toAgentError("access_denied", "This agent connection no longer has access.")
    }
    await confirm()
    const result = await operation()
    await confirm()
    return result
  }

  function execute(directory: string, arguments_: string[], signal: AbortSignal) {
    return runLearningCommand(
      [
        ...arguments_,
        "--actor",
        actor,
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
        ...(learning.learningDatabaseUrl
          ? { learningDatabaseUrl: learning.learningDatabaseUrl }
          : {}),
      },
    )
  }

  function runCommand(directory: string, arguments_: string[], signal: AbortSignal) {
    return withConfirmedAccess(() => execute(directory, arguments_, signal))
  }

  async function run(directory: string, arguments_: string[]) {
    try {
      return await input.serialize((signal) => runCommand(directory, arguments_, signal))
    } catch (error) {
      throw safeLearningError(error)
    }
  }

  function sessionArguments(session?: { id: string; label?: string }) {
    if (!session) return []
    // Joined to the flag so a value starting with "-" is read as data.
    return [
      `--session-id=${session.id}`,
      ...(session.label === undefined ? [] : [`--session-label=${session.label}`]),
    ]
  }

  return {
    async getGuidance({
      task,
      limit,
      session,
    }: {
      task?: string
      limit?: number
      session?: { id: string; label?: string }
    }) {
      const directory = await storeDirectory()
      if (!directory)
        return { guidanceId: null, text: "", learnings: [], screenshotsAllowed: false }
      const store = directory
      function recall(taskArguments: string[]) {
        return input.serialize((signal) =>
          withConfirmedAccess(async () => {
            const result = (await execute(
              store,
              [
                "recall",
                ...taskArguments,
                "--limit",
                String(limit ?? 20),
                ...sessionArguments(session),
              ],
              signal,
            )) as {
              guidanceId: string
              text: string
              memories: { id: string; deliveryId: string }[]
            }
            // Agents may capture as soon as we reply. Read consent after recall, while
            // the lock still excludes changes, not just when they later upload the image.
            const screenshotsAllowed = Boolean(await input.screenshots?.grantId())
            return {
              screenshotsAllowed,
              guidanceId: result.guidanceId,
              text: result.text,
              learnings: result.memories.map(({ id, deliveryId }) => ({ id, deliveryId })),
            }
          }),
        )
      }
      try {
        // The task goes through a private file so it never shows in the process list.
        return await (task === undefined
          ? recall([])
          : withPrivateFile(task, (file) => recall(["--task-file", file])))
      } catch (error) {
        throw safeLearningError(error)
      }
    },

    async reportUsage(report: {
      commitSha?: unknown
      used: { before?: Screenshot; after?: Screenshot }[]
    }) {
      const screenshots = report.used.flatMap((item) =>
        [item.before, item.after].filter((shot) => shot !== undefined),
      )
      if (screenshots.some((shot) => shot.file !== undefined))
        throw toAgentError("invalid_input", "Hub accepts screenshots only as base64 data.")
      if (screenshots.length > 0 && !input.screenshots)
        throw toAgentError(
          "unsupported",
          "This Hub has no screenshot storage set up. Send the report without screenshots.",
        )
      try {
        return await input.serialize(async (signal) => {
          const grantId =
            screenshots.length > 0 ? ((await input.screenshots?.grantId()) ?? null) : null
          if (screenshots.length > 0 && !grantId)
            throw toAgentError(
              "unsupported",
              "Screenshots are not allowed for this repository. Send the report without them.",
            )
          const directory = await storeDirectory()
          if (!directory)
            throw toAgentError("not_found", "This repository has no learnings to report on.")
          const result = await withPrivateFile(JSON.stringify(report), (file) =>
            runCommand(
              directory,
              ["report-usage", file, ...(grantId ? ["--grant", grantId] : [])],
              signal,
            ),
          )
          // The store checked the images and the grant first, so Hub keeps only accepted bytes.
          // Consent withdrawn meanwhile leaves nothing to keep; recovery deletes any late copy.
          if (grantId && (await input.screenshots!.grantId()) === grantId) {
            for (const shot of screenshots) {
              await input.screenshots!.save({
                grantId,
                bytes: Buffer.from(String(shot.data), "base64"),
              })
            }
          }
          if (
            typeof report.commitSha === "string" &&
            /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(report.commitSha)
          )
            await input.requestScore?.(report.commitSha)
          return result
        })
      } catch (error) {
        throw safeLearningError(error)
      }
    },

    async submitSession(session: { sessionId: string; pickAndPolishNotes?: SubmittedNote[] }) {
      const notes = session.pickAndPolishNotes ?? []
      if (notes.length === 0)
        return {
          sessionId: session.sessionId,
          addedEpisodes: 0,
          addedEvents: 0,
          note: "Hub keeps only Pick & polish notes, and this session had none.",
        }

      const notesConsent = input.notes
      try {
        return await input.serialize(async (signal) => {
          const grantId = (await notesConsent?.grantId()) ?? null
          if (!notesConsent || !grantId)
            throw toAgentError(
              "grant_inactive",
              `This repository doesn't let Hub learn from Pick & polish notes, so nothing was stored. A repository administrator can turn on "Learn from Pick & polish notes" in Learnings settings at ${input.learningsUrl}.`,
            )

          const directory = await storeDirectory()
          if (!directory)
            throw toAgentError("not_found", "This repository has no learning store yet.")
          const batches = pickAndPolishNoteBatches(notes, (message) =>
            toAgentError("invalid_input", message),
          )
          let summary: NoteImportSummary | undefined
          for (const batch of batches) {
            const content = JSON.stringify({
              sessionId: session.sessionId,
              user: `github:${notesConsent.user}`,
              messages: [],
              pickAndPolishNotes: batch,
            })
            const { noteEventIds, ...result } = (await withPrivateFile(content, (file) =>
              runCommand(directory, ["import", "agent-session", file, "--grant", grantId], signal),
            )) as NoteImportSummary & { noteEventIds: string[] }
            if (!Array.isArray(noteEventIds))
              throw new Error("The learning import did not return Pick & polish event IDs.")
            // A retry can add no events but still finish marking a committed chunk.
            await notesConsent.received(noteEventIds)
            if (!summary) summary = result
            else {
              summary.addedEpisodes += result.addedEpisodes
              summary.addedEvents += result.addedEvents
              summary.skippedMessages += result.skippedMessages
            }
          }
          return summary
        })
      } catch (error) {
        throw safeLearningError(error)
      }
    },

    async listLearnings({ state }: { state?: string[] }) {
      const directory = await storeDirectory()
      if (!directory) return []
      return run(directory, [
        "memories",
        "--purpose",
        "instruction",
        ...(state ?? []).flatMap((value) => ["--state", value]),
      ])
    },

    async getLearning({ id }: { id: string }) {
      if (!LEARNING_ID.test(id)) throw toAgentError("invalid_input", "The learning ID is invalid.")
      const directory = await storeDirectory()
      if (!directory) throw toAgentError("not_found", `Learning ${id} was not found.`)
      const item = (await run(directory, [
        "show",
        id,
        "--purpose",
        "instruction",
      ])) as StoredLearning
      const { record } = item
      const summary = {
        id: record.id,
        state: record.state,
        recalled: item.status.recallEligible,
        withheld: item.withheld,
      }
      if (record.state === "accepted" && !item.withheld && item.status.recallEligible)
        return summary
      // A learning no one accepted is not guidance, so its text stays with people.
      const withheld = { ...summary, withheld: true }
      if (record.state !== "proposed") return withheld
      return {
        ...withheld,
        decide: {
          note: "Only a person can decide. Ask a repository administrator to accept or reject it on the Hub Learnings page.",
          url: input.learningsUrl,
        },
      }
    },
  }
}
