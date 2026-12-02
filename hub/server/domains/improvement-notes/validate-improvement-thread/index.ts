import { isDeepStrictEqual } from "node:util"

import {
  agentBodyMaximumUnits,
  agentStatuses,
  bodyMaximumBytes,
  loginPattern,
  threadMaximumBytes,
  uuidPattern,
  workStatuses,
} from "../constants.ts"
import { isWellFormedText } from "../../../utils/is-well-formed-text/index.ts"
import { ImprovementNoteError } from "../errors.ts"
import { isValidNoteText } from "../is-valid-note-text/index.ts"

type Thread = Record<string, unknown> & { messages: Record<string, unknown>[] }

function invalid(message: string): never {
  throw new ImprovementNoteError("invalid", message)
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function keys(value: Record<string, unknown>, expected: string[]) {
  return isDeepStrictEqual(Object.keys(value).sort(), [...expected].sort())
}

/** Accepts an author snapshot only for the note's owner, with a GitHub avatar or none. */
function validateAuthor(author: unknown, ownerId: number) {
  if (
    !object(author) ||
    !keys(author, ["avatarUrl", "id", "login"]) ||
    author.id !== ownerId ||
    typeof author.login !== "string" ||
    !loginPattern.test(author.login)
  )
    invalid("Author snapshots must identify this note's owner.")
  const avatar = author.avatarUrl
  if (avatar === null) return
  const url =
    typeof avatar === "string" &&
    avatar.length <= 2048 &&
    isWellFormedText(avatar) &&
    URL.parse(avatar)
  if (
    !url ||
    url.protocol !== "https:" ||
    url.hostname !== "avatars.githubusercontent.com" ||
    url.username ||
    url.password ||
    url.port
  )
    invalid("Author avatar must be a supported GitHub URL.")
}

function validateBody(body: unknown, agent: boolean) {
  if (typeof body !== "string" || !isValidNoteText(body))
    invalid("Message body must be nonblank text without hidden control characters.")
  if (Buffer.byteLength(body, "utf8") > bodyMaximumBytes)
    invalid(`Message body must be ${bodyMaximumBytes} UTF-8 bytes or fewer.`)
  if (agent && body.length > agentBodyMaximumUnits)
    invalid(`Copilot body must be ${agentBodyMaximumUnits} UTF-16 code units or fewer.`)
}

/**
 * Checks a note's conversation as the Rails Hub did: an owner-only author snapshot, unique
 * message IDs, agent answers that reference earlier requests, a note status that matches its
 * requests, and saved history that only ever grows.
 */
export function validateImprovementThread(input: {
  thread: unknown
  localId: string
  status: string
  ownerId: number
  previous: unknown
}): Thread {
  const { thread, localId, status, ownerId } = input
  if (!object(thread)) invalid("The note thread must be a JSON object.")
  if (Buffer.byteLength(JSON.stringify(thread), "utf8") > threadMaximumBytes)
    invalid(`The note thread must be ${threadMaximumBytes} UTF-8 bytes of JSON or fewer.`)
  const fields = [
    "messages",
    "originalStatus",
    ...("originalAuthor" in thread ? ["originalAuthor"] : []),
  ]
  if (!keys(thread, fields)) invalid("Thread fields must match the conversation shape.")
  if ("originalAuthor" in thread) validateAuthor(thread.originalAuthor, ownerId)
  const originalStatus = thread.originalStatus
  if (!workStatuses.includes(originalStatus as (typeof workStatuses)[number]))
    invalid("originalStatus must be a work status.")
  const messages = thread.messages
  if (!Array.isArray(messages)) invalid("messages must be an array.")
  const ids = new Set([localId])
  const requests = new Set([localId])
  const statuses = [originalStatus]
  for (const message of messages as unknown[]) {
    if (!object(message)) invalid("messages must be JSON objects.")
    const role = message.role
    if (role !== "author" && role !== "copilot") invalid("Message role must be author or copilot.")
    const expected = ["id", "role", "body", "status"]
    if (role === "copilot") expected.push("requestIds")
    if (role === "author" && "author" in message) expected.push("author")
    if (!keys(message, expected)) invalid("Message fields do not match its role.")
    if (typeof message.id !== "string" || !uuidPattern.test(message.id) || ids.has(message.id))
      invalid("Message IDs must be unique UUIDs.")
    const allowed: readonly string[] = role === "copilot" ? agentStatuses : workStatuses
    if (!allowed.includes(message.status as string))
      invalid("Message status does not match its role.")
    validateBody(message.body, role === "copilot")
    if (role === "author") {
      if ("author" in message) validateAuthor(message.author, ownerId)
      requests.add(message.id)
      statuses.push(message.status)
    } else {
      const references = message.requestIds
      if (
        !Array.isArray(references) ||
        !references.length ||
        new Set(references).size !== references.length ||
        !references.every((reference) => requests.has(reference as string))
      )
        invalid("requestIds must uniquely reference the original or preceding author messages.")
    }
    ids.add(message.id)
  }
  const aggregate = ["open", "sent", "blocked", "ready"].find((value) => statuses.includes(value))
  const resolved = status === "resolved" && statuses.every((value) => value === "ready")
  if (status !== (resolved ? "resolved" : aggregate))
    invalid("The note status must match its requests.")
  validateHistory(input.previous, thread as Thread)
  return thread as Thread
}

function validateHistory(previous: unknown, thread: Thread) {
  if (!object(previous) || !Array.isArray(previous.messages)) return
  if (
    "originalAuthor" in previous &&
    !isDeepStrictEqual(previous.originalAuthor, thread.originalAuthor)
  )
    invalid("The original author snapshot cannot change.")
  const saved = previous.messages as Record<string, unknown>[]
  if (thread.messages.length < saved.length) invalid("Saved messages cannot be removed or changed.")
  saved.forEach((old, index) => {
    const current = thread.messages[index]
    const ignored = old.role === "author" ? ["status", ...("author" in old ? [] : ["author"])] : []
    function without(value: Record<string, unknown> | undefined) {
      return (
        value && Object.fromEntries(Object.entries(value).filter(([key]) => !ignored.includes(key)))
      )
    }
    if (!isDeepStrictEqual(without(old), without(current)))
      invalid("Saved messages cannot be removed, changed or reordered.")
  })
}
