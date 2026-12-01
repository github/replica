import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { expect, it, onTestFinished } from "vitest"

import { runLearningCommand } from "../../../integrations/learning/run-learning-command"
import { prisma } from "../../../integrations/prisma"
import { recordPickAndPolishNotesReceived } from "../../../repositories/learning-settings/record-pick-and-polish-notes-received"
import { learningStoreArguments } from "../../learning/learning-store-arguments"
import { createLearningMcpBackend } from "."

it("imports a full results batch with the submitter's identity and original reply positions", async () => {
  const repository = await prisma.repository.create({
    data: {
      nameWithOwner: "team/checkout",
      defaultBranch: "main",
      learningSetting: { create: {} },
    },
  })
  await mkdir(resolve(".local"), { recursive: true })
  const root = await mkdtemp(resolve(".local/hosted-notes-"))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const directory = join(root, "repositories", repository.id)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  await writeFile(
    join(directory, "config.json"),
    JSON.stringify({
      schemaVersion: "replica.learning-config/v1",
      memory: { provider: "sqlite" },
    }),
    { mode: 0o600 },
  )
  const learning = {
    root,
    cliPath: resolve("../packages/learning/bin/replica-learning.mjs"),
    nodePath: process.execPath,
    staticDirectories: [],
  }
  const store = learningStoreArguments({
    directory,
    repositoryId: repository.id,
    repositoryScope: "github.com/repositories/123",
  })
  const grant = (await runLearningCommand(
    [
      "grants",
      "add",
      "--purpose",
      "review",
      "--source",
      "agent_session",
      "--basis",
      "Allow notes for review.",
      "--by",
      "github:designer",
      ...store,
    ],
    learning,
  )) as { id: string }
  const backend = createLearningMcpBackend({
    connectionId: "test",
    learningsUrl: "https://hub.example/learnings",
    learning,
    repository: { id: repository.id, githubRepositoryId: 123n },
    confirmAccess: () => Promise.resolve(true),
    serialize: (operation) => operation(new AbortController().signal),
    toAgentError: (code, message) => new Error(`${code}: ${message}`),
    notes: {
      user: "designer",
      grantId: () => Promise.resolve(grant.id),
      received: (ids) => recordPickAndPolishNotesReceived(prisma, repository.id, ids),
    },
  })
  const otherNotes = Array.from({ length: 200 }, (_, i) => ({
    localId: `n-${i}`,
    body: `Note ${i}`,
  }))
  const replies = Array.from({ length: 201 }, (_, i) => ({
    id: `r-${i}`,
    role: i === 0 ? ("copilot" as const) : ("author" as const),
    author: { login: "claimed-reviewer" },
    body: `Reply ${i}`,
  }))
  const longNote = {
    localId: "thread",
    body: "Keep a label.",
    thread: {
      originalAuthor: { login: "claimed-reviewer" },
      messageOffset: 500,
      messages: replies,
    },
  }

  await expect(
    backend.submitSession({
      sessionId: "one",
      pickAndPolishNotes: [...otherNotes, longNote],
    }),
  ).resolves.toMatchObject({ addedEpisodes: 202, addedEvents: 402 })
  const where = { repositoryId: repository.id }
  const first = await prisma.repositoryLearningSetting.findUniqueOrThrow({ where })
  expect(first.notesReceivedAt).not.toBeNull()
  await expect(
    backend.submitSession({
      sessionId: "two",
      pickAndPolishNotes: [longNote, ...otherNotes],
    }),
  ).resolves.toMatchObject({ addedEvents: 0 })
  expect(
    (await prisma.repositoryLearningSetting.findUniqueOrThrow({ where })).notesReceivedAt,
  ).toEqual(first.notesReceivedAt)
  expect(await prisma.pickAndPolishNoteReceipt.count({ where })).toBe(402)

  const observations = (await runLearningCommand(
    ["observations", "--purpose", "review", ...store],
    learning,
  )) as {
    events: { actor: { id: string }; payload: { text: string; sequence: number } }[]
  }
  const byText = new Map(observations.events.map((event) => [event.payload.text, event]))
  expect(byText.get("Keep a label.")?.actor.id).toBe("github:designer")
  expect(byText.get("Reply 0")?.actor.id).toBe("agent:hub-connection-test")
  expect(byText.get("Reply 200")).toMatchObject({
    actor: { id: "github:designer" },
    payload: { sequence: 701 },
  })
}, 30_000)
