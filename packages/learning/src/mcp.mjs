import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { z } from "zod"
import { LearningError } from "./errors.mjs"

// Agents see a safe code-specific message for this class, so hosts need it too.
export { LearningError }

const SUBMIT_AT_END =
  "When the session ends, call submit_session with the conversation so reviewers' feedback can become new learnings. If you completed a Pick & polish batch, also pass the notes returned by improvement_results unchanged as pickAndPolishNotes. Those notes include the confirmed Copilot replies; do not send the earlier immutable batch notes instead."

// A person working alone rarely ends a chat on purpose, so a local server asks for the
// conversation after every request instead. A resent session stores only what's new.
const SUBMIT_EACH_REQUEST =
  "After you finish each request, call submit_session with the conversation so far, using the same sessionId each time, so feedback can become new learnings. For long conversations send chunks of at most 5,000 messages, setting messageOffset to the number of earlier messages. Do not wait for the session to end. If you completed a Pick & polish batch, also pass the notes returned by improvement_results unchanged as pickAndPolishNotes. Those notes include the confirmed Copilot replies; do not send the earlier immutable batch notes instead."

const SUBMIT_NOTES_ONLY =
  "After completing a Pick & polish batch, call submit_session with the same sessionId and the notes returned by improvement_results as pickAndPolishNotes. Do not send conversations or chat messages. If the request is too large to send, split the notes across calls. To split one long thread, preserve note and reply IDs and add the number of earlier replies in this batch to its original thread.messageOffset (default 0). Keep the note and reply text unchanged."

const SAFE_LEARNING_ERROR_MESSAGES = Object.freeze({
  invalid_input: "The request was invalid.",
  invalid_record: "A learning record is invalid.",
  scope_violation: "This operation is outside the configured repository scope.",
  purpose_not_granted: "The required purpose is not covered by an active grant.",
  grant_inactive:
    "A person must add an active grant. For local MCP, run replica-learning grants add --purpose review --purpose instruction --purpose evaluation --source agent_session --basis 'Agreed to learn from chats in this repository.' --by github:YOUR_LOGIN. If this server has --grant, run replica-learning grants list to find an active grant, add --grant CHAT_GRANT_ID to its command, then restart Copilot. Hosted tools should use their grant controls.",
  not_found: "The requested learning record was not found.",
  conflict: "The data changed during this operation. Refresh it before retrying.",
  stale_review: "This review is out of date. Refresh the learning before deciding.",
  identity_revalidation_required: "The repository identity needs confirmation before continuing.",
  invalid_transition: "This decision is not available for the learning's current state.",
  human_required: "A human decision is required.",
  provider_incompatible: "The configured provider does not support this operation.",
  storage_corrupt: "The learning store is damaged and cannot complete this request.",
  storage_outcome_unknown:
    "The outcome could not be confirmed. Check stored state before retrying.",
  unsupported:
    "The configured provider does not support this operation. Review its capabilities and data destination; if its destination is unknown, a person can add an explicit grant with replica-learning grants add --purpose review --purpose instruction --purpose evaluation --source agent_session --basis 'Agreed to learn from chats in this repository.' --by github:YOUR_LOGIN. Hosted tools should use their grant controls.",
  unauthorized: "The configured service rejected its credentials.",
  unavailable: "The configured service is currently unavailable.",
})

function instructionsFor(submitEachRequest, submitSessionMode) {
  return `This server holds the learnings a team accepted from past reviews of its prototypes.

Before you start a task, call get_guidance with a short description of the task and follow the learnings it returns. Keep its guidanceId and each learning's deliveryId.

When a learning may change something visible, capture a screenshot before you edit and another once the change is in place, but only when get_guidance returned screenshotsAllowed: true. After you commit, call report_usage with the commit SHA and only the learnings you actually applied.

${submitSessionMode === "notes-only" ? SUBMIT_NOTES_ONLY : submitEachRequest ? SUBMIT_EACH_REQUEST : SUBMIT_AT_END}

Only a person can accept, reject, edit, or delete a learning. get_learning tells you how a person can decide on a proposed one.`
}

// Added only when the host can ask the person itself, so other hosts' agents are not
// told about a tool they do not have. Descriptions repeat it because clients may not
// pass server instructions on to the agent.
const REVIEW_OFFER =
  "at the next natural pause tell the person how many suggestions are waiting and ask whether they want to review them. Offer to call review_learnings, but call it only if they agree. It shows a form when supported or gives commands they can run. Offer at most once in a session unless the waiting count increases."

const REVIEW_INSTRUCTIONS = `

When submit_session or get_guidance returns waitingForReview above 0, ${REVIEW_OFFER} The person sees the suggestions in a form when supported; otherwise, they get commands to review them.`

const session = z
  .object({
    id: z.string().describe("The agent session ID, so recall and reports link to one session."),
    label: z.string().optional().describe("A short readable name for the session."),
  })
  .optional()

const screenshot = z
  .object({
    file: z
      .string()
      .min(1)
      .refine(
        (value) =>
          !/^(?:[/\\]|[a-z]:)/i.test(value) &&
          !value.includes("\0") &&
          !value.split(/[/\\]/).includes(".."),
        {
          message: "Use a relative PNG path inside the server directory.",
        },
      )
      .optional()
      .describe("A PNG file's path, inside the directory the server runs in. Local only."),
    data: z
      .string()
      .optional()
      .describe("The PNG bytes in base64, instead of file. Hub accepts only this."),
    route: z.string().describe("The prototype route shown, such as /settings."),
    viewport: z.object({ width: z.number().int(), height: z.number().int() }),
    theme: z.string().describe("The color theme shown, such as light or dark."),
    capturedAt: z
      .string()
      .describe(
        "When it was captured, in UTC with six fractional digits, such as 2026-10-09T12:00:00.000000Z.",
      ),
  })
  .refine(({ file, data }) => (file === undefined) !== (data === undefined), {
    message: "Provide exactly one screenshot source: file or data.",
  })
  .optional()

const login = z.object({ login: z.string() })

// Only what learning keeps from a Pick & polish note. Anything else the canvas
// returns, such as selectors and request IDs, is dropped here.
const pickAndPolishNote = z.object({
  localId: z.string(),
  body: z.string().nullable().optional(),
  anchor: z
    .object({
      route: z.object({ pathname: z.string().optional() }).optional(),
      tagName: z.string().optional(),
      accessibleName: z.string().optional(),
    })
    .optional(),
  thread: z
    .object({
      originalAuthor: login.optional(),
      messageOffset: z.number().int().nonnegative().safe().optional(),
      messages: z
        .array(
          z.object({
            id: z.string(),
            role: z.enum(["author", "copilot"]),
            body: z.string(),
            author: login.optional(),
          }),
        )
        .optional(),
    })
    .nullable()
    .optional(),
})

/**
 * Builds the learning MCP server around a host's backend. The tools, their
 * descriptions, and the agent instructions live here once, so the local server and Hub
 * behave the same while each host decides how to reach its store.
 *
 * @param {{
 *   getGuidance(input: object): Promise<unknown>
 *   reportUsage(input: object): Promise<unknown>
 *   submitSession(input: object): Promise<unknown>
 *   listLearnings(input: object): Promise<unknown>
 *   getLearning(input: object): Promise<unknown>
 *   reviewLearnings?(): Promise<unknown>
 * }} backend
 *   reviewLearnings is optional. It can show a form or return commands for the person
 *   to run when the client cannot show forms.
 * @param {{
 *   name?: string
 *   version?: string
 *   submitEachRequest?: boolean
 *   submitSessionMode?: "conversation" | "notes-only"
 *   errorMessages?: Readonly<Record<string, string>>
 *   onError?: (error: unknown) => void
 * }} [options]
 *   submitEachRequest asks the agent to submit after every request rather than when
 *   the session ends. notes-only limits submit_session to Pick & polish notes.
 *   onError receives the original failure for host-side diagnostics; the agent sees
 *   only a safe summary.
 */
export function createLearningMcpServer(
  backend,
  {
    name = "replica-learning",
    version = "0.0.0",
    submitEachRequest = false,
    submitSessionMode = "conversation",
    errorMessages,
    onError,
  } = {},
) {
  const canReview = typeof backend.reviewLearnings === "function"
  const safeMessages = { ...SAFE_LEARNING_ERROR_MESSAGES, ...errorMessages }
  const base = instructionsFor(submitEachRequest, submitSessionMode)
  const instructions = canReview ? base + REVIEW_INSTRUCTIONS : base
  const reviewOffer = canReview ? ` When waitingForReview is above 0, ${REVIEW_OFFER}` : ""
  const server = new McpServer({ name, version }, { instructions })
  function tool(id, config, call) {
    server.registerTool(id, config, async (input) => {
      try {
        return {
          content: [{ type: "text", text: JSON.stringify(await call(input), null, 2) }],
        }
      } catch (error) {
        onError?.(error)
        const code = error instanceof LearningError ? error.code : null
        const safeMessage = code && Object.hasOwn(safeMessages, code) ? safeMessages[code] : null
        const text = safeMessage
          ? `${code}: ${safeMessage}`
          : "The learning store could not complete this request."
        return { isError: true, content: [{ type: "text", text }] }
      }
    })
  }

  tool(
    "get_guidance",
    {
      title: "Get guidance",
      description: `Returns the accepted learnings that fit a task, as text to follow plus each learning's id and deliveryId, and whether report_usage accepts screenshots. Records that this guidance was given. Call it before starting work, and after you commit, call report_usage with only the learnings you applied.${reviewOffer}`,
      inputSchema: {
        task: z.string().optional().describe("A short description of the task."),
        limit: z
          .number()
          .int()
          .positive()
          .max(20)
          .optional()
          .describe("The most learnings to return."),
        session,
      },
    },
    (input) => backend.getGuidance(input),
  )
  tool(
    "report_usage",
    {
      title: "Report usage",
      description:
        "Records which delivered learnings you applied in a commit. Call it after each commit that applied any. When get_guidance said screenshotsAllowed, capture a before screenshot ahead of the edit and an after screenshot once the change is in place. Sending the same reportId again changes nothing.",
      inputSchema: {
        reportId: z.string().describe("An ID you choose, so a retry is not counted twice."),
        guidanceIds: z
          .array(z.string())
          .min(1)
          .describe("The guidanceIds the learnings came from."),
        commitSha: z.string().describe("The full SHA of the commit that applied them."),
        prototypeId: z.string().optional(),
        session,
        used: z.array(
          z.object({
            deliveryId: z.string().describe("A deliveryId from get_guidance."),
            before: screenshot,
            after: screenshot,
          }),
        ),
      },
      annotations: { idempotentHint: true },
    },
    (input) => backend.reportUsage(input),
  )
  tool(
    "submit_session",
    {
      title: "Submit session",
      description:
        submitSessionMode === "notes-only"
          ? `Stores only Pick & polish notes for this session. Do not send conversation messages. ${SUBMIT_NOTES_ONLY}`
          : `Stores this session's user and agent messages and its outcome, so feedback in it can become learnings. ${submitEachRequest ? "Call it after you finish each request, not only when the session ends. " : SUBMIT_AT_END + " "}When available, waitingForReview says how many suggestions are waiting for a person's decision. Messages are matched by position. Send the conversation in order, with each tool call or output as an empty tool message, and keep each earlier message's user and time unchanged. For long conversations send chunks of at most 5,000 messages with the same sessionId, setting messageOffset to the number of earlier messages. Resend a chunk if its messages change.${reviewOffer}`,
      inputSchema:
        submitSessionMode === "notes-only"
          ? z
              .object({
                sessionId: z.string(),
                pickAndPolishNotes: z.array(pickAndPolishNote).optional(),
              })
              .strict()
          : {
              sessionId: z.string(),
              task: z.string().optional(),
              user: z.string().optional().describe("The person, as github:<login>, if known."),
              startedAt: z.string().optional().describe("An ISO 8601 time."),
              messageOffset: z
                .number()
                .int()
                .nonnegative()
                .safe()
                .optional()
                .describe("The number of earlier messages when sending a conversation in chunks."),
              messages: z.array(
                z.object({
                  role: z.enum(["user", "agent", "tool"]),
                  text: z.string().describe("Leave empty for a tool message; it is not stored."),
                  at: z.string().optional().describe("An ISO 8601 time."),
                }),
              ),
              outcome: z
                .object({
                  status: z.enum(["success", "failure", "partial", "unknown"]),
                  summary: z.string().optional(),
                })
                .optional(),
              pickAndPolishNotes: z
                .array(pickAndPolishNote)
                .optional()
                .describe(
                  "The notes array returned by improvement_results after you complete a Pick & polish batch, unchanged. It includes the confirmed Copilot replies. Each note is stored once and resending it adds only new replies.",
                ),
            },
      annotations: { idempotentHint: true },
    },
    (input) => backend.submitSession(input),
  )
  tool(
    "list_learnings",
    {
      title: "List learnings",
      description:
        "Lists learning IDs and states without their text. Use get_guidance to read accepted learnings; that records what the agent received.",
      inputSchema: {
        state: z
          .array(z.enum(["proposed", "accepted", "rejected", "retired"]))
          .optional()
          .describe("Only these states. All states when omitted."),
      },
      annotations: { readOnlyHint: true },
    },
    async (input) =>
      (await backend.listLearnings(input)).map(({ record, status, withheld }) => ({
        id: record.id,
        state: record.state,
        kind: record.kind,
        withheld: !(record.state === "accepted" && !withheld && status.recallEligible),
        recalled: status.recallEligible,
      })),
  )
  tool(
    "get_learning",
    {
      title: "Get learning",
      description:
        "Shows one learning's ID, state, and any decision commands, never its text. Use get_guidance to read accepted learning text; that records what the agent received.",
      inputSchema: { id: z.string() },
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      const { id, state, kind, withheld, recalled, decide } = await backend.getLearning(input)
      return {
        id,
        state,
        ...(kind === undefined ? {} : { kind }),
        ...(withheld === undefined ? {} : { withheld }),
        ...(recalled === undefined ? {} : { recalled }),
        ...(decide === undefined ? {} : { decide }),
      }
    },
  )
  if (typeof backend.reviewLearnings === "function")
    tool(
      "review_learnings",
      {
        title: "Review learnings",
        description:
          "Offers the person a way to review suggested learnings and updates. It shows forms when supported or returns commands they can run. Call it only when the person agrees.",
        inputSchema: {},
      },
      () => backend.reviewLearnings(),
    )
  return server
}
