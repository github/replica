import { randomUUID } from "node:crypto"
import { describe, expect, it } from "vitest"

import { validateImprovementThread } from "./index.ts"

const ownerId = 7

function author(id: string, status: string, body = "Make it bigger") {
  return { id, role: "author", body, status }
}

function copilot(requestIds: string[], body = "Done", status = "ready") {
  return { id: randomUUID(), role: "copilot", body, status, requestIds }
}

function check(
  messages: object[],
  status: string,
  {
    originalStatus = "open",
    previous = null,
    localId = randomUUID(),
  }: { originalStatus?: string; previous?: unknown; localId?: string } = {},
) {
  return () =>
    validateImprovementThread({
      thread: { originalStatus, messages },
      localId,
      status,
      ownerId,
      previous,
    })
}

describe("validateImprovementThread()", () => {
  it("lets a saved request change status or gain its author, but not change its text", () => {
    const request = author(randomUUID(), "open")
    const previous = { originalStatus: "ready", messages: [request] }
    const snapshot = { id: ownerId, login: "mona", avatarUrl: null }
    const options = { originalStatus: "ready", previous }

    expect(
      check([{ ...request, status: "ready", author: snapshot }], "ready", options),
    ).not.toThrow()
    expect(check([{ ...request, body: "Make it smaller" }], "open", options)).toThrow(
      "Saved messages cannot be removed, changed or reordered.",
    )
    expect(
      check([{ ...request, status: "ready" }], "ready", {
        ...options,
        previous: { ...previous, messages: [{ ...request, author: snapshot }] },
      }),
    ).toThrow("Saved messages cannot be removed, changed or reordered.")
  })

  it("keeps saved answers and the saved original author unchanged", () => {
    const localId = randomUUID()
    const answer = copilot([localId])
    const previous = {
      originalStatus: "ready",
      originalAuthor: { id: ownerId, login: "mona", avatarUrl: null },
      messages: [answer],
    }

    expect(
      check([{ ...answer, status: "blocked" }], "ready", {
        originalStatus: "ready",
        previous: { originalStatus: "ready", messages: [answer] },
        localId,
      }),
    ).toThrow("Saved messages cannot be removed, changed or reordered.")
    expect(() =>
      validateImprovementThread({
        thread: { ...previous, originalAuthor: { ...previous.originalAuthor, login: "octo" } },
        localId,
        status: "ready",
        ownerId,
        previous,
      }),
    ).toThrow("The original author snapshot cannot change.")
  })

  it("refuses reused message IDs, including the note's own ID", () => {
    const localId = randomUUID()
    const id = randomUUID()

    expect(check([author(id, "open"), author(id, "open")], "open", { localId })).toThrow(
      "Message IDs must be unique UUIDs.",
    )
    expect(check([author(localId, "open")], "open", { localId })).toThrow(
      "Message IDs must be unique UUIDs.",
    )
  })

  it("requires answers to reference earlier requests once each", () => {
    const localId = randomUUID()
    const later = randomUUID()

    expect(
      check([copilot([later]), author(later, "open")], "open", {
        originalStatus: "ready",
        localId,
      }),
    ).toThrow("requestIds must uniquely reference")
    expect(
      check([copilot([localId, localId])], "ready", { originalStatus: "ready", localId }),
    ).toThrow("requestIds must uniquely reference")
  })

  it("limits answer length in UTF-16 code units and every body in UTF-8 bytes", () => {
    const localId = randomUUID()
    const options = { originalStatus: "ready", localId }

    expect(check([copilot([localId], "😀".repeat(1_000))], "ready", options)).not.toThrow()
    expect(check([copilot([localId], "😀".repeat(1_001))], "ready", options)).toThrow(
      "Copilot body must be 2000 UTF-16 code units or fewer.",
    )
    expect(check([author(randomUUID(), "open", "é".repeat(5_001))], "open")).toThrow(
      "Message body must be 10000 UTF-8 bytes or fewer.",
    )
    expect(check([author(randomUUID(), "open", " \n ")], "open")).toThrow(
      "Message body must be nonblank text without hidden control characters.",
    )
  })

  it("rejects characters that hide or reorder text, but keeps ordinary scripts and emoji", () => {
    for (const text of [
      "Tab\tand\r\nlines 👩‍💻",
      "می\u200Cخواهم",
      "שלום\u200F",
      "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}",
    ])
      expect(check([author(randomUUID(), "open", text)], "open")).not.toThrow()
    for (const hidden of ["\u202E", "\u2066", "\u200B", "\uFEFF", "\u0007", "\u{E0041}"])
      expect(check([author(randomUUID(), "open", `Ship${hidden}it`)], "open")).toThrow(
        "Message body must be nonblank text without hidden control characters.",
      )
  })

  it("bounds the stored conversation", () => {
    const messages = Array.from({ length: 14 }, () =>
      author(randomUUID(), "open", "a".repeat(9_500)),
    )

    expect(check(messages.slice(0, 13), "open")).not.toThrow()
    expect(check(messages, "open")).toThrow(
      "The note thread must be 131072 UTF-8 bytes of JSON or fewer.",
    )
  })

  it("matches the note status to its least advanced request", () => {
    const requests = [author(randomUUID(), "blocked"), author(randomUUID(), "sent")]

    expect(check(requests, "sent", { originalStatus: "ready" })).not.toThrow()
    expect(check(requests, "blocked", { originalStatus: "ready" })).toThrow(
      "The note status must match its requests.",
    )
    expect(check([requests[0]!], "blocked", { originalStatus: "ready" })).not.toThrow()
    expect(check([requests[0]!], "resolved", { originalStatus: "ready" })).toThrow(
      "The note status must match its requests.",
    )
    expect(
      check([author(randomUUID(), "ready")], "resolved", { originalStatus: "ready" }),
    ).not.toThrow()
    expect(
      check([author(randomUUID(), "ready")], "ready", { originalStatus: "ready" }),
    ).not.toThrow()
  })

  it("accepts only GitHub avatar URLs in author snapshots", () => {
    function withAvatar(avatarUrl: string) {
      return check(
        [{ ...author(randomUUID(), "open"), author: { id: ownerId, login: "mona", avatarUrl } }],
        "open",
      )
    }

    expect(withAvatar("https://avatars.githubusercontent.com/u/1?v=4")).not.toThrow()
    expect(withAvatar("https://example.com/u/1")).toThrow(
      "Author avatar must be a supported GitHub URL.",
    )
    expect(withAvatar("http://avatars.githubusercontent.com/u/1")).toThrow(
      "Author avatar must be a supported GitHub URL.",
    )
  })
})
