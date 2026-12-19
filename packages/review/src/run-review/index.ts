import {
  CopilotClient,
  ToolSet,
  type CopilotSession,
  type PermissionRequestResult,
  type SessionEvent,
  type SystemMessageConfig,
  type SystemMessageSection,
} from "@github/copilot-sdk"
import { execFile } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname, join, resolve, sep } from "node:path"
import { promisify } from "node:util"

import { count } from "../format/index.ts"
import {
  BlankReplyError,
  parseReviewOutput,
  reviewSchema,
  type ReviewOutput,
} from "../review-output/index.ts"

const execFileAsync = promisify(execFile)

export interface ReviewUsage {
  calls: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  // Billed AI units, in billionths.
  nanoAiu: number
}

export interface ReviewRun {
  ok: boolean
  timedOut: boolean
  error?: string
  durationMs: number
  // The snapshot the reviewer read. Finding paths start with it.
  root: string
  output?: ReviewOutput
  usage: ReviewUsage
  toolCalls: Record<string, number>
  // Permission requests refused, such as reads outside the snapshot.
  rejected: string[]
  // The reply was a placeholder rather than a review.
  blank?: boolean
  // Blank replies retried before this reply. Their cost, time and tool use are included.
  blankReplies?: number
}

export interface ReviewRequest {
  root: string
  scratch: string
  model: string
  reasoningEffort?: string
  // Sections of the runtime's own system prompt to leave out.
  removeSections?: SystemMessageSection[]
  method: string
  // The repository's instructions, from a trusted copy rather than the snapshot. Empty for none.
  instructions: string
  prompt: string
  timeoutMs: number
  gitHubToken: string
  // A file to save the session's events in, one JSON object a line, for reading how the review went.
  transcript?: string
}

// The runtime reads tokens such as GH_TOKEN before the one it's given, so reviews
// use their own variable and pass the token explicitly. Locally, the GitHub CLI's
// token works.
export async function copilotToken() {
  const token = process.env.REVIEW_GITHUB_TOKEN
  if (token) return token
  try {
    return (await execFileAsync("gh", ["auth", "token"])).stdout.trim()
  } catch {
    throw new Error(
      "AI review needs a GitHub token. Run `gh auth login` or set REVIEW_GITHUB_TOKEN.",
    )
  }
}

// The SDK package pins the Copilot runtime it starts, so its version names both.
export async function runtimeVersion() {
  const file = join(import.meta.dirname, "../../node_modules/@github/copilot-sdk/package.json")
  return (JSON.parse(await readFile(file, "utf8")) as { version: string }).version
}

export const emptyUsage = (): ReviewUsage => ({
  calls: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  nanoAiu: 0,
})

export function countUsage(session: CopilotSession, usage: ReviewUsage) {
  session.on("assistant.usage", ({ data }) => {
    usage.calls += 1
    usage.inputTokens += data.inputTokens ?? 0
    usage.outputTokens += data.outputTokens ?? 0
    usage.cacheReadTokens += data.cacheReadTokens ?? 0
    usage.cacheWriteTokens += data.cacheWriteTokens ?? 0
    usage.nanoAiu += data.copilotUsage?.totalNanoAiu ?? 0
  })
}

// A Copilot runtime that keeps its state in the scratch folder, away from the user's
// Copilot settings, instructions, skills and memory. Its environment holds no tokens
// apart from the one it's given. The caller starts and stops it.
export async function isolatedClient(scratch: string, gitHubToken: string) {
  const home = join(scratch, "home")
  const temporary = join(scratch, "tmp")
  const state = join(scratch, "copilot")
  await Promise.all(
    [home, temporary, state].map((directory) => mkdir(directory, { recursive: true })),
  )
  return new CopilotClient({
    mode: "empty",
    baseDirectory: state,
    gitHubToken,
    logLevel: "error",
    env: {
      PATH: [dirname(process.execPath), "/usr/bin", "/bin"].join(":"),
      HOME: home,
      TMPDIR: temporary,
      LANG: "en_US.UTF-8",
    },
  })
}

// The session's history, with the events it leaves out, such as usage, as they were seen.
async function saveTranscript(file: string, session: CopilotSession, seen: SessionEvent[]) {
  const history = await session.getEvents().catch(() => [])
  const ids = new Set(history.map((event) => event.id))
  const events = [...history, ...seen.filter((event) => !ids.has(event.id))].sort((a, b) =>
    a.timestamp.localeCompare(b.timestamp),
  )
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, events.map((event) => `${JSON.stringify(event)}\n`).join(""))
}

// Whether a path the reviewer asks to read is the snapshot or inside it once .. is resolved.
// The snapshot has no links, so resolving the path's text is enough.
function insideSnapshot(root: string, path: string) {
  const resolved = resolve(root, path)
  return resolved === root || resolved.startsWith(root + sep)
}

// Runs one review in its own isolated Copilot runtime. The reviewer can only view,
// grep and glob files in the snapshot. The snapshot may be untrusted, so the runtime
// reads no instructions, settings, MCP servers, extensions, skills or hooks from it.
export async function runReview(request: ReviewRequest): Promise<ReviewRun> {
  const { root, scratch, model, reasoningEffort, removeSections, method, instructions } = request
  const { prompt, timeoutMs, gitHubToken, transcript } = request
  const systemMessage: SystemMessageConfig = {
    mode: "customize",
    sections: {
      ...Object.fromEntries(
        (removeSections ?? []).map((section) => [section, { action: "remove" }]),
      ),
      custom_instructions: instructions
        ? { action: "replace", content: instructions }
        : { action: "remove" },
    },
    content: method,
  }
  const started = performance.now()
  const usage = emptyUsage()
  const toolCalls: Record<string, number> = {}
  const rejected: string[] = []
  const finish = (result: Pick<ReviewRun, "ok"> & Partial<ReviewRun>): ReviewRun => ({
    timedOut: false,
    durationMs: performance.now() - started,
    root,
    usage,
    toolCalls,
    rejected,
    ...result,
  })
  const client = await isolatedClient(scratch, gitHubToken)
  let session: CopilotSession | undefined
  const seen: SessionEvent[] = []
  try {
    await client.start()
    session = await client.createSession({
      model,
      ...(reasoningEffort ? { reasoningEffort } : {}),
      workingDirectory: root,
      availableTools: new ToolSet().addBuiltIn(["view", "grep", "glob"]),
      systemMessage,
      skipCustomInstructions: true,
      enableOnDemandInstructionDiscovery: false,
      enableConfigDiscovery: false,
      enableHostGitOperations: false,
      enableSessionStore: false,
      enableSkills: false,
      enableFileHooks: false,
      skipEmbeddingRetrieval: true,
      memory: { enabled: false },
      infiniteSessions: { enabled: false },
      onPermissionRequest: (permission): PermissionRequestResult => {
        if (permission.kind === "read" && !permission.requestSandboxBypass) {
          if (insideSnapshot(root, permission.resolvedPath ?? permission.path)) {
            return { kind: "approve-once" }
          }
        }
        rejected.push(
          permission.kind === "read"
            ? `read ${permission.resolvedPath ?? permission.path}`
            : permission.kind,
        )
        return { kind: "reject", feedback: "Only files inside the repository can be read." }
      },
    })
    countUsage(session, usage)
    if (transcript) session.on((event) => seen.push(event))
    session.on("tool.execution_start", ({ data }) => {
      toolCalls[data.toolName] = (toolCalls[data.toolName] ?? 0) + 1
    })
    const messages: string[] = []
    session.on("assistant.message", ({ data }) => {
      if (data.content.trim() !== "") messages.push(data.content)
    })
    const reply = await session.sendAndWait({ prompt, responseSchema: reviewSchema }, timeoutMs)
    const content = reply?.data.content ?? ""
    try {
      return finish({ ok: true, output: parseReviewOutput(content) })
    } catch (error) {
      // How far the reviewer got, and whether it wrote text before replying.
      const earlier = messages
        .filter((message) => message !== content)
        .map((message) => message.length)
      const tools = Object.values(toolCalls).reduce((sum, calls) => sum + calls, 0)
      const longest = earlier.length > 0 ? ` of up to ${Math.max(...earlier)} characters` : ""
      const progress = `after ${count(usage.calls, "model call")}, ${count(tools, "tool call")} and ${count(earlier.length, "earlier message")}${longest}`
      if (error instanceof BlankReplyError) {
        return finish({ ok: false, blank: true, error: `${error.message}, ${progress}` })
      }
      // The error goes to the log, so it leaves out the reply, which a transcript keeps.
      return finish({ ok: false, error: `${(error as Error).message}, ${progress}` })
    }
  } catch (error) {
    const message = (error as Error).message
    const timedOut = message.startsWith("Timeout after")
    // A timeout stops the wait but not the agent.
    if (timedOut) await session?.abort().catch(() => {})
    return finish({ ok: false, timedOut, error: message })
  } finally {
    if (transcript && session) await saveTranscript(transcript, session, seen).catch(() => {})
    await session?.disconnect().catch(() => {})
    await client.stop().catch(() => [])
  }
}
