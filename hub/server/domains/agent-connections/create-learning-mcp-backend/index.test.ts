import { mkdtemp, readFile, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, onTestFinished, vi } from "vitest"

import { LearningCommandError } from "../../../integrations/learning/run-learning-command/errors.ts"
import { LearningExecutionBusyError } from "../../../integrations/postgres/with-learning-execution-lock/errors.ts"
import { createLearningMcpBackend } from "."

const runLearningCommand = vi.hoisted(() => vi.fn())
vi.mock("../../../integrations/learning/run-learning-command/index.ts", () => ({
  runLearningCommand,
}))

function createBackend(
  root: string,
  toAgentError: (code: string, message: string) => Error = (code, message) =>
    new Error(`${code}: ${message}`),
  serialize: <T>(operation: (signal: AbortSignal) => Promise<T>) => Promise<T> = (operation) =>
    operation(new AbortController().signal),
) {
  return createLearningMcpBackend({
    confirmAccess: () => Promise.resolve(true),
    connectionId: "connection",
    learning: {
      applicationRoot: join(root, "app"),
      cliPath: "replica-learning",
      learningDatabaseUrl: "postgresql://learning",
      nodePath: process.execPath,
      root: join(root, "learning"),
      staticDirectories: [],
    },
    learningsUrl: "https://hub.example/learnings",
    repository: { id: "9f8f1d8e-4c1a-4a4b-8d43-6a9f6a6e7f10", githubRepositoryId: 1n },
    serialize,
    toAgentError,
  })
}

async function expectSafeLearningErrorMapping(code: string) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "replica-agent-backend-")))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const toAgentError = vi.fn(
    (mappedCode: string, message: string) => new Error(`${mappedCode}: ${message}`),
  )
  runLearningCommand.mockRejectedValueOnce(new LearningCommandError(code, "Safe details."))
  const backend = createBackend(root, toAgentError)

  await expect(backend.listLearnings({})).rejects.toThrow(`${code}: Safe details.`)
  expect(toAgentError).toHaveBeenCalledWith(code, "Safe details.")
}

it("keeps server details out of what agents see when the store fails", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "replica-agent-backend-")))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  runLearningCommand.mockRejectedValueOnce(
    new LearningCommandError("storage_corrupt", `The store at ${root} is damaged.`),
  )
  const toAgentError = vi.fn((code: string, message: string) => new Error(`${code}: ${message}`))
  const backend = createBackend(root, toAgentError)

  const failure = backend.listLearnings({})

  await expect(failure).rejects.toThrow("internal_error: Learning command failed.")
  expect(toAgentError).toHaveBeenCalledWith("internal_error", "Learning command failed.")
})

it("maps unknown learning errors rejected before serialization runs the command", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "replica-agent-backend-")))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const toAgentError = vi.fn((code: string, message: string) => new Error(`${code}: ${message}`))
  function serialize<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    void operation
    return Promise.reject<T>(
      new LearningCommandError("storage_corrupt", `The store at ${root} is damaged.`),
    )
  }
  runLearningCommand.mockClear()
  const backend = createBackend(root, toAgentError, serialize)

  await expect(backend.listLearnings({})).rejects.toThrow(
    "internal_error: Learning command failed.",
  )
  expect(toAgentError).toHaveBeenCalledWith("internal_error", "Learning command failed.")
  expect(runLearningCommand).not.toHaveBeenCalled()
})

it("returns a retryable agent error when learning work is already running", async () => {
  const backend = createBackend("/private/learning", undefined, () =>
    Promise.reject(new LearningExecutionBusyError()),
  )

  await expect(
    submitSession(backend, {
      sessionId: "session-1",
      pickAndPolishNotes: [{ localId: "note-1", body: "Keep the labels visible." }],
    }),
  ).rejects.toThrow("busy: Another learning operation is still running. Try again.")
})

it("preserves the conflict learning error mapping", async () => {
  await expectSafeLearningErrorMapping("conflict")
})

it("preserves the invalid-input learning error mapping", async () => {
  await expectSafeLearningErrorMapping("invalid_input")
})

it("preserves the invalid-transition learning error mapping", async () => {
  await expectSafeLearningErrorMapping("invalid_transition")
})

it("preserves the inactive-grant learning error mapping", async () => {
  await expectSafeLearningErrorMapping("grant_inactive")
})

it("preserves the not-found learning error mapping", async () => {
  await expectSafeLearningErrorMapping("not_found")
})

it("preserves the unsupported learning error mapping", async () => {
  await expectSafeLearningErrorMapping("unsupported")
})

it("passes the task through a private file and session values as data", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "replica-agent-backend-")))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  let task = ""
  runLearningCommand.mockImplementationOnce(async (arguments_: string[]) => {
    task = await readFile(arguments_[arguments_.indexOf("--task-file") + 1]!, "utf8")
    return { guidanceId: "guidance", text: "Use tokens.", memories: [] }
  })
  const backend = createLearningMcpBackend({
    confirmAccess: () => Promise.resolve(true),
    connectionId: "connection",
    learning: {
      applicationRoot: join(root, "app"),
      cliPath: "replica-learning",
      learningDatabaseUrl: "postgresql://learning",
      nodePath: process.execPath,
      root: join(root, "learning"),
      staticDirectories: [],
    },
    learningsUrl: "https://hub.example/learnings",
    repository: { id: "9f8f1d8e-4c1a-4a4b-8d43-6a9f6a6e7f10", githubRepositoryId: 1n },
    serialize: (operation) => operation(new AbortController().signal),
    toAgentError: (code, message) => new Error(`${code}: ${message}`),
  })

  await backend.getGuidance({ task: "-private task", session: { id: "-s", label: "-l" } })

  const arguments_ = runLearningCommand.mock.calls.at(-1)![0] as string[]
  expect(task).toBe("-private task")
  expect(arguments_).not.toContain("-private task")
  expect(arguments_).toEqual(expect.arrayContaining(["--session-id=-s", "--session-label=-l"]))
})

it("withholds guidance when the connection loses access while the command runs", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "replica-agent-backend-")))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  runLearningCommand.mockResolvedValueOnce({ guidanceId: "g", text: "Secret.", memories: [] })
  const backend = createLearningMcpBackend({
    confirmAccess: vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false),
    connectionId: "connection",
    learning: {
      applicationRoot: join(root, "app"),
      cliPath: "replica-learning",
      learningDatabaseUrl: "postgresql://learning",
      nodePath: process.execPath,
      root: join(root, "learning"),
      staticDirectories: [],
    },
    learningsUrl: "https://hub.example/learnings",
    repository: { id: "9f8f1d8e-4c1a-4a4b-8d43-6a9f6a6e7f10", githubRepositoryId: 1n },
    serialize: (operation) => operation(new AbortController().signal),
    toAgentError: (code, message) => new Error(`${code}: ${message}`),
  })

  const guidance = backend.getGuidance({})

  await expect(guidance).rejects.toThrow("access_denied")
})

it("withholds the text of a learning no one has accepted", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "replica-agent-backend-")))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const id = "mem_0123456789abcdef01234567"
  runLearningCommand.mockResolvedValueOnce({
    record: { id, state: "proposed", text: "Unreviewed idea." },
    status: { recallEligible: false },
    withheld: false,
  })
  const backend = createBackend(root)

  const learning = await backend.getLearning({ id })

  expect(JSON.stringify(learning)).not.toContain("Unreviewed idea.")
  expect(learning).toMatchObject({ id, state: "proposed", withheld: true })
  expect(runLearningCommand.mock.calls.at(-1)![0]).toEqual(
    expect.arrayContaining(["show", id, "--purpose", "instruction"]),
  )
})

it("returns flat metadata without the text of an accepted learning", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "replica-agent-backend-")))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const id = "mem_0123456789abcdef01234567"
  runLearningCommand.mockResolvedValueOnce({
    record: { id, state: "accepted", text: "Private learning text." },
    status: { recallEligible: true },
    withheld: false,
  })
  const backend = createBackend(root)

  const learning = await backend.getLearning({ id })

  expect(learning).toEqual({ id, state: "accepted", recalled: true, withheld: false })
  expect(JSON.stringify(learning)).not.toContain("Private learning text.")
})

it("rejects an option-like learning ID before invoking the CLI", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "replica-agent-backend-")))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  runLearningCommand.mockClear()
  const backend = createBackend(root)

  await expect(backend.getLearning({ id: "--help" })).rejects.toThrow(
    "invalid_input: The learning ID is invalid.",
  )

  expect(runLearningCommand).not.toHaveBeenCalled()
})

it("gives no guidance for a repository without a learning store", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "replica-agent-backend-")))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  runLearningCommand.mockClear()
  const backend = createLearningMcpBackend({
    confirmAccess: () => Promise.resolve(true),
    connectionId: "connection",
    learning: {
      applicationRoot: join(root, "app"),
      cliPath: "replica-learning",
      nodePath: process.execPath,
      root: join(root, "learning"),
      staticDirectories: [],
    },
    learningsUrl: "https://hub.example/learnings",
    repository: { id: "9f8f1d8e-4c1a-4a4b-8d43-6a9f6a6e7f10", githubRepositoryId: 1n },
    screenshots: { grantId: () => Promise.resolve("old-grant"), save: vi.fn() },
    serialize: (operation) => operation(new AbortController().signal),
    toAgentError: (code, message) => new Error(`${code}: ${message}`),
  })

  const guidance = await backend.getGuidance({ task: "Build a form" })

  expect(guidance).toEqual({ guidanceId: null, text: "", learnings: [], screenshotsAllowed: false })
  expect(runLearningCommand).not.toHaveBeenCalled()
})

it.each([
  { consent: "active", capture: true },
  { consent: "withdrawn", capture: false },
])(
  "returns current capture permission when consent is $consent after recall",
  async ({ capture }) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "replica-agent-backend-")))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    let grant: string | null = "previous-grant"
    let locked = false
    runLearningCommand.mockImplementationOnce(() => {
      if (!capture) grant = null
      return Promise.resolve({ guidanceId: "guidance", text: "", memories: [] })
    })
    const backend = createLearningMcpBackend({
      confirmAccess: () => Promise.resolve(true),
      connectionId: "connection",
      learning: {
        applicationRoot: join(root, "app"),
        cliPath: "replica-learning",
        learningDatabaseUrl: "postgresql://learning",
        nodePath: process.execPath,
        root: join(root, "learning"),
        staticDirectories: [],
      },
      learningsUrl: "https://hub.example/learnings",
      repository: { id: "9f8f1d8e-4c1a-4a4b-8d43-6a9f6a6e7f10", githubRepositoryId: 1n },
      screenshots: {
        grantId: () => {
          expect(locked).toBe(true)
          return Promise.resolve(grant)
        },
        save: vi.fn(),
      },
      serialize: async (operation) => {
        locked = true
        try {
          return await operation(new AbortController().signal)
        } finally {
          locked = false
        }
      },
      toAgentError: (code, message) => new Error(`${code}: ${message}`),
    })

    await expect(backend.getGuidance({})).resolves.toMatchObject({
      guidanceId: "guidance",
      screenshotsAllowed: capture,
    })
  },
)

type SessionSubmission = Parameters<ReturnType<typeof createLearningMcpBackend>["submitSession"]>[0]

function submitSession(backend: ReturnType<typeof createLearningMcpBackend>, submission: object) {
  return backend.submitSession(submission as SessionSubmission)
}

function createSessionBackend(
  root: string,
  notes: { grantId(): Promise<string | null>; received(receiptIds: string[]): Promise<void> },
  events: string[] = [],
) {
  return createLearningMcpBackend({
    confirmAccess: () => {
      events.push("access")
      return Promise.resolve(true)
    },
    connectionId: "connection",
    notes: {
      user: "ana-designer",
      grantId: async () => {
        events.push("grant")
        return notes.grantId()
      },
      received: async (receiptIds) => {
        events.push("received")
        await notes.received(receiptIds)
      },
    },
    learning: {
      applicationRoot: join(root, "app"),
      cliPath: "replica-learning",
      learningDatabaseUrl: "postgresql://learning",
      nodePath: process.execPath,
      root: join(root, "learning"),
      staticDirectories: [],
    },
    learningsUrl: "https://hub.example/learnings",
    repository: { id: "9f8f1d8e-4c1a-4a4b-8d43-6a9f6a6e7f10", githubRepositoryId: 1n },
    serialize: async <T>(operation: (signal: AbortSignal) => Promise<T>) => {
      events.push("serialize:start")
      try {
        return await operation(new AbortController().signal)
      } finally {
        events.push("serialize:end")
      }
    },
    toAgentError: (code: string, message: string) => new Error(`${code}: ${message}`),
  })
}

async function createSessionTestRoot() {
  const root = await realpath(await mkdtemp(join(process.cwd(), ".agent-session-test-")))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  return root
}

it("imports only supplied Pick & Polish notes as the connected GitHub user", async () => {
  const root = await createSessionTestRoot()
  let imported: Record<string, unknown> | undefined
  let importArguments: string[] | undefined
  const events: string[] = []
  const received = vi.fn(async () => {})
  runLearningCommand.mockImplementationOnce(async (arguments_: string[]) => {
    events.push("import")
    importArguments = arguments_
    const file = arguments_[arguments_.indexOf("agent-session") + 1]!
    const parsed: unknown = JSON.parse(await readFile(file, "utf8"))
    imported = parsed as Record<string, unknown>
    return { addedEpisodes: 2, addedEvents: 2, noteEventIds: ["request", "reply"] }
  })
  const backend = createSessionBackend(
    root,
    {
      grantId: () => Promise.resolve("pick-polish-grant"),
      received,
    },
    events,
  )
  const note = {
    localId: "note-1",
    body: "Make the button easier to tap.",
    thread: { messages: [{ id: "reply-1", role: "copilot" as const, body: "I enlarged it." }] },
  }

  await submitSession(backend, {
    sessionId: "session-1",
    task: "Do not store this private task.",
    user: "github:untrusted-agent-input",
    messages: [{ role: "user", text: "Do not store this private chat." }],
    pickAndPolishNotes: [note],
  })

  expect(imported).toMatchObject({
    sessionId: "session-1",
    user: "github:ana-designer",
    messages: [],
    pickAndPolishNotes: [note],
  })
  expect(imported).not.toHaveProperty("task")
  expect(JSON.stringify(imported)).not.toContain("private")
  expect(importArguments).toEqual(
    expect.arrayContaining([
      "--grant",
      "pick-polish-grant",
      "--repository",
      "github.com/repositories/1",
    ]),
  )
  expect(received).toHaveBeenCalledExactlyOnceWith(["request", "reply"])
  expect(events).toEqual([
    "serialize:start",
    "grant",
    "access",
    "import",
    "access",
    "received",
    "serialize:end",
  ])
})

it("retries the same stored evidence after an import commits but its receipt fails", async () => {
  const root = await createSessionTestRoot()
  const received = vi.fn().mockRejectedValueOnce(new Error("marker unavailable"))
  const noteEventIds = ["request"]
  runLearningCommand
    .mockResolvedValueOnce({ addedEpisodes: 2, addedEvents: 1, noteEventIds })
    .mockResolvedValueOnce({ addedEpisodes: 0, addedEvents: 0, noteEventIds })
  const backend = createSessionBackend(root, {
    grantId: () => Promise.resolve("pick-polish-grant"),
    received,
  })
  const note = {
    localId: "note-1",
    body: "Make the button easier to tap.",
    thread: { messages: [] },
  }

  const submission = {
    sessionId: "session-1",
    task: "Build a checkout form.",
    user: "github:untrusted-agent-input",
    messages: [],
    pickAndPolishNotes: [note],
  }
  await expect(submitSession(backend, submission)).rejects.toThrow("marker unavailable")
  await expect(submitSession(backend, submission)).resolves.toEqual({
    addedEpisodes: 0,
    addedEvents: 0,
  })
  expect(received.mock.calls).toEqual([[noteEventIds], [noteEventIds]])
})

it("rejects ambiguous or overflowing positions before importing any chunk", async () => {
  const root = await createSessionTestRoot()
  const backend = createSessionBackend(root, {
    grantId: () => Promise.resolve("grant"),
    received: vi.fn(),
  })
  const notes = Array.from({ length: 200 }, (_, i) => ({ localId: `n-${i}`, body: "A request." }))
  const badOffset = {
    localId: "long-thread",
    thread: {
      messageOffset: Number.MAX_SAFE_INTEGER - 200,
      messages: Array.from({ length: 201 }, (_, i) => ({
        id: `r-${i}`,
        role: "author",
        body: "A reply.",
      })),
    },
  }
  const repeatedReply = {
    ...badOffset,
    thread: {
      messages: [...badOffset.thread.messages, { id: "r-0", role: "author", body: "Edited." }],
    },
  }
  for (const last of [notes[0], badOffset, repeatedReply]) {
    await expect(
      submitSession(backend, {
        sessionId: "session",
        pickAndPolishNotes: [...notes, last],
      }),
    ).rejects.toThrow("invalid_input")
  }
  expect(runLearningCommand).not.toHaveBeenCalled()
})

it("stores no notes and reports an inactive grant without note consent", async () => {
  const root = await createSessionTestRoot()
  const backend = createSessionBackend(root, {
    grantId: () => Promise.resolve(null),
    received: vi.fn(async () => {}),
  })
  const submission = {
    sessionId: "session-1",
    task: "Build a checkout form.",
    user: "github:untrusted-agent-input",
    messages: [],
    pickAndPolishNotes: [
      {
        localId: "note-1",
        body: "Make the button easier to tap.",
        thread: { messages: [] },
      },
    ],
  }

  await expect(submitSession(backend, submission)).rejects.toThrow(
    /grant_inactive.*repository.*Pick & Polish notes/i,
  )
  expect(
    runLearningCommand.mock.calls.some(([arguments_]) =>
      (arguments_ as string[]).includes("agent-session"),
    ),
  ).toBe(false)
})

it("refuses screenshots for a repository that has not allowed them", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "replica-agent-backend-")))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  runLearningCommand.mockClear()
  const backend = createLearningMcpBackend({
    confirmAccess: () => Promise.resolve(true),
    connectionId: "connection",
    learning: {
      applicationRoot: join(root, "app"),
      cliPath: "replica-learning",
      learningDatabaseUrl: "postgresql://learning",
      nodePath: process.execPath,
      root: join(root, "learning"),
      staticDirectories: [],
    },
    learningsUrl: "https://hub.example/learnings",
    repository: { id: "9f8f1d8e-4c1a-4a4b-8d43-6a9f6a6e7f10", githubRepositoryId: 1n },
    screenshots: { grantId: () => Promise.resolve(null), save: vi.fn() },
    serialize: (operation) => operation(new AbortController().signal),
    toAgentError: (code, message) => new Error(`${code}: ${message}`),
  })

  const report = backend.reportUsage({ used: [{ after: { data: "aW1hZ2U=" } }] })

  await expect(report).rejects.toThrow("unsupported")
  expect(runLearningCommand).not.toHaveBeenCalled()
})

it("keeps screenshot bytes only while the repository still allows screenshots", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "replica-agent-backend-")))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  runLearningCommand.mockClear()
  runLearningCommand.mockResolvedValueOnce({ recorded: 1 }).mockResolvedValueOnce({ recorded: 1 })
  const grantId = vi
    .fn()
    .mockResolvedValueOnce("grant-1")
    .mockResolvedValueOnce("grant-1")
    .mockResolvedValueOnce("grant-1")
    .mockResolvedValueOnce(null)
  const save = vi.fn()
  const backend = createLearningMcpBackend({
    confirmAccess: () => Promise.resolve(true),
    connectionId: "connection",
    learning: {
      applicationRoot: join(root, "app"),
      cliPath: "replica-learning",
      learningDatabaseUrl: "postgresql://learning",
      nodePath: process.execPath,
      root: join(root, "learning"),
      staticDirectories: [],
    },
    learningsUrl: "https://hub.example/learnings",
    repository: { id: "9f8f1d8e-4c1a-4a4b-8d43-6a9f6a6e7f10", githubRepositoryId: 1n },
    screenshots: { grantId, save },
    serialize: (operation) => operation(new AbortController().signal),
    toAgentError: (code, message) => new Error(`${code}: ${message}`),
  })

  await backend.reportUsage({ used: [{ after: { data: "aW1hZ2U=" } }] })
  await backend.reportUsage({ used: [{ after: { data: "aW1hZ2U=" } }] })

  expect(runLearningCommand.mock.calls[0]![0]).toEqual(
    expect.arrayContaining(["--grant", "grant-1"]),
  )
  expect(save).toHaveBeenCalledOnce()
  expect(save).toHaveBeenCalledWith({ grantId: "grant-1", bytes: Buffer.from("image") })
})

it("asks Hub to score the commit an agent reports usage for", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "replica-agent-backend-")))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  runLearningCommand.mockResolvedValueOnce({ recorded: 1 })
  const requestScore = vi.fn()
  const backend = createLearningMcpBackend({
    confirmAccess: () => Promise.resolve(true),
    connectionId: "connection",
    learning: {
      applicationRoot: join(root, "app"),
      cliPath: "replica-learning",
      learningDatabaseUrl: "postgresql://learning",
      nodePath: process.execPath,
      root: join(root, "learning"),
      staticDirectories: [],
    },
    learningsUrl: "https://hub.example/learnings",
    repository: { id: "9f8f1d8e-4c1a-4a4b-8d43-6a9f6a6e7f10", githubRepositoryId: 1n },
    requestScore,
    serialize: (operation) => operation(new AbortController().signal),
    toAgentError: (code, message) => new Error(`${code}: ${message}`),
  })

  await backend.reportUsage({ commitSha: "a".repeat(40), used: [] })

  expect(requestScore).toHaveBeenCalledWith("a".repeat(40))
})
