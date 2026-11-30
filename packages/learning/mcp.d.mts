import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import type { MemoryReading, MemoryRecord, PickAndPolishNote } from "./index.mjs"

export { LearningError } from "./index.mjs"

/**
 * What a host supplies to serve the learning tools. Each method receives the tool's
 * checked input and returns the JSON the agent sees. A LearningError with a known code
 * gives the agent a safe summary; all other errors produce a generic failure message.
 */
export interface LearningMcpBackend {
  getGuidance(input: {
    task?: string
    limit?: number
    session?: { id: string; label?: string }
  }): Promise<unknown>
  reportUsage(input: {
    reportId: string
    guidanceIds: string[]
    commitSha: string
    prototypeId?: string
    session?: { id: string; label?: string }
    used: Array<{
      deliveryId: string
      before?: McpScreenshot
      after?: McpScreenshot
    }>
  }): Promise<unknown>
  submitSession(input: {
    sessionId: string
    task?: string
    user?: string
    startedAt?: string
    /** The number of earlier messages when sending a conversation in chunks. */
    messageOffset?: number
    /** Messages in order; a tool message keeps its place, empty. */
    messages: Array<{
      role: "user" | "agent" | "tool"
      text: string
      at?: string
    }>
    outcome?: {
      status: "success" | "failure" | "partial" | "unknown"
      summary?: string
    }
    /** The notes improvement_results returned, so they become evidence too. */
    pickAndPolishNotes?: PickAndPolishNote[]
  }): Promise<unknown>
  /** Returns the store's memory readings; the tool shortens them for the agent. */
  listLearnings(input: {
    state?: Array<"proposed" | "accepted" | "rejected" | "retired">
  }): Promise<MemoryReading[]>
  getLearning(input: { id: string }): Promise<McpLearningSummary>
  /**
   * Optional. Offers the person a way to decide on pending suggestions, through a form
   * when supported or commands they can run. The agent cannot make the decision.
   */
  reviewLearnings?(): Promise<unknown>
}

/** What get_learning shows the agent. The tool drops any other field. */
export interface McpLearningSummary {
  id: string
  state: MemoryRecord["state"]
  kind?: MemoryRecord["kind"]
  withheld?: boolean
  recalled?: boolean
  /** How a person decides on a suggestion: commands to run, or a page to open. */
  decide?: { note: string; accept?: string; reject?: string; url?: string }
}

/** A PNG inside the server directory, or base64 PNG data. Hosts must check links before opening files. */
export type McpScreenshot = ({ file: string; data?: never } | { data: string; file?: never }) & {
  route: string
  viewport: { width: number; height: number }
  theme: string
  /** UTC with six fractional digits, such as 2026-10-09T12:00:00.000000Z. */
  capturedAt: string
}

interface LearningMcpOptions {
  name?: string
  version?: string
  /** Asks the agent to submit after every request, not when the session ends. */
  submitEachRequest?: boolean
  /** Fixed recovery instructions keyed by error code. Never use request or error text. */
  errorMessages?: Readonly<Record<string, string>>
  /** Receives original failures for host-side diagnostics; details are not sent to agents. */
  onError?: (error: unknown) => void
}

export interface NotesOnlyLearningMcpBackend extends Omit<LearningMcpBackend, "submitSession"> {
  submitSession: (input: {
    sessionId: string
    pickAndPolishNotes?: PickAndPolishNote[]
  }) => Promise<unknown>
}

/** Builds the learning MCP server around a host's backend. Connect a transport. */
export function createLearningMcpServer(
  backend: LearningMcpBackend,
  options?: LearningMcpOptions & { submitSessionMode?: "conversation" },
): McpServer
export function createLearningMcpServer(
  backend: NotesOnlyLearningMcpBackend,
  options: LearningMcpOptions & { submitSessionMode: "notes-only" },
): McpServer
