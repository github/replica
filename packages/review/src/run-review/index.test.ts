import {
  CopilotClient,
  ToolSet,
  type CopilotClientOptions,
  type CopilotSession,
  type PermissionRequest,
  type SessionConfig,
} from "@github/copilot-sdk"
import { randomUUID } from "node:crypto"
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, sep } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { ReviewOutput } from "../review-output/index.ts"
import { runReview, type ReviewRequest } from "./index.ts"

// Notes the options of each Copilot runtime the review creates, leaving the runtime itself real.
const clients = vi.hoisted(() => [] as CopilotClientOptions[])
vi.mock(import("@github/copilot-sdk"), async (importOriginal) => {
  const sdk = await importOriginal()
  const CopilotClient = new Proxy(sdk.CopilotClient, {
    construct(target, args, newTarget) {
      clients.push(args[0])
      return Reflect.construct(target, args, newTarget)
    },
  })
  return { ...sdk, CopilotClient }
})

const folders: string[] = []

afterEach(async () => {
  clients.length = 0
  vi.unstubAllEnvs()
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })))
})

async function workspace() {
  const base = await realpath(await mkdtemp(join(tmpdir(), "run-review-")))
  folders.push(base)
  const root = join(base, "repository")
  const scratch = join(base, "scratch")
  await mkdir(root)
  await mkdir(scratch)
  return { base, root, scratch }
}

const review: ReviewOutput = {
  findings: [],
  overall_correctness: "patch is correct",
  overall_explanation: "Nothing needs fixing.",
  overall_confidence_score: 0.9,
}

const request = (root: string, scratch: string): ReviewRequest => ({
  root,
  scratch,
  model: "test-model",
  removeSections: ["tone"],
  method: "Review the change.",
  instructions: "Marker: TRUSTED",
  prompt: "Review it.",
  timeoutMs: 1000,
  gitHubToken: "test-token",
})

interface Turn {
  config: SessionConfig
  emit: (type: string, data: object) => void
}

// Stands in for the Copilot runtime. Each session answers its prompt with reply.
function fakeRuntime(reply: (turn: Turn) => Promise<string> | string) {
  vi.spyOn(CopilotClient.prototype, "start").mockResolvedValue(undefined)
  const stop = vi.spyOn(CopilotClient.prototype, "stop").mockResolvedValue([])
  const createSession = vi
    .spyOn(CopilotClient.prototype, "createSession")
    .mockImplementation(async (config) => {
      const handlers: [string | undefined, (event: object) => void][] = []
      const emit = (type: string, data: object) => {
        const event = { type, data, id: randomUUID(), timestamp: new Date().toISOString() }
        for (const [wanted, handler] of handlers)
          if (wanted === undefined || wanted === type) handler(event)
      }
      const session = {
        on: (type: string | ((event: object) => void), handler?: (event: object) => void) => {
          handlers.push(typeof type === "string" ? [type, handler!] : [undefined, type])
          return () => {}
        },
        sendAndWait: async () => ({ data: { content: await reply({ config, emit }) } }),
        getEvents: async () => [],
        abort: async () => {},
        disconnect: async () => {},
      }
      return session as unknown as CopilotSession
    })
  return { createSession, stop }
}

describe("runReview", () => {
  it("lets the reviewer read only the snapshot, guided by the trusted instructions", async () => {
    const { root, scratch } = await workspace()
    const decisions: Record<string, unknown> = {}
    const { createSession } = fakeRuntime(async ({ config, emit }) => {
      emit("tool.execution_start", { toolName: "view" })
      const permissions = {
        "a file in the snapshot": { kind: "read", path: join(root, "hub/a.ts") },
        "the snapshot itself": { kind: "read", path: root },
        "a path that leaves and reenters the snapshot": {
          kind: "read",
          path: [root, "hub", "..", "a.ts"].join(sep),
        },
        "a sibling folder": { kind: "read", path: `${root}-other/a.ts` },
        "a path that climbs out of the snapshot": {
          kind: "read",
          path: [root, "..", "outside.txt"].join(sep),
        },
        "a link out of the snapshot": {
          kind: "read",
          path: join(root, "link"),
          resolvedPath: "/etc/hosts",
        },
        "a read around the sandbox": {
          kind: "read",
          path: join(root, "a.ts"),
          requestSandboxBypass: true,
        },
        "a write": { kind: "write", fileName: join(root, "a.ts") },
        "a command": { kind: "shell", fullCommandText: "cat a.ts" },
      }
      for (const [name, permission] of Object.entries(permissions)) {
        const decision = await config.onPermissionRequest!(permission as PermissionRequest, {
          sessionId: "session",
        })
        decisions[name] = (decision as { kind: string }).kind
      }
      return JSON.stringify(review)
    })

    const run = await runReview(request(root, scratch))

    expect(decisions).toEqual({
      "a file in the snapshot": "approve-once",
      "the snapshot itself": "approve-once",
      "a path that leaves and reenters the snapshot": "approve-once",
      "a sibling folder": "reject",
      "a path that climbs out of the snapshot": "reject",
      "a link out of the snapshot": "reject",
      "a read around the sandbox": "reject",
      "a write": "reject",
      "a command": "reject",
    })
    expect(run).toMatchObject({ ok: true, output: review, toolCalls: { view: 1 } })
    expect(run.rejected).toHaveLength(6)
    const config = createSession.mock.calls[0]![0]
    const tools = config.availableTools
    expect(tools instanceof ToolSet ? tools.toArray().toSorted() : tools).toEqual([
      "builtin:glob",
      "builtin:grep",
      "builtin:view",
    ])
    expect(config).toMatchObject({
      workingDirectory: root,
      skipCustomInstructions: true,
      enableOnDemandInstructionDiscovery: false,
      enableConfigDiscovery: false,
      enableFileHooks: false,
      enableSkills: false,
      systemMessage: {
        sections: {
          tone: { action: "remove" },
          custom_instructions: { action: "replace", content: "Marker: TRUSTED" },
        },
      },
    })
  })

  it("starts its runtime apart from the caller's Copilot setup and tokens", async () => {
    vi.stubEnv("GH_TOKEN", "caller-token")
    vi.stubEnv("GITHUB_TOKEN", "caller-token")
    const { root, scratch } = await workspace()
    fakeRuntime(() => JSON.stringify(review))

    await runReview(request(root, scratch))

    expect(clients).toHaveLength(1)
    const [{ mode, baseDirectory, gitHubToken, env }] = clients as [CopilotClientOptions]
    // Without the "empty" mode, the runtime applies the Copilot CLI's defaults, such as
    // installed plugins.
    expect({ mode, gitHubToken }).toEqual({ mode: "empty", gitHubToken: "test-token" })
    for (const folder of [baseDirectory, env?.HOME]) {
      expect(folder?.startsWith(`${scratch}${sep}`), folder).toBe(true)
    }
    // Without its own environment, the runtime inherits the caller's.
    expect(Object.values(env ?? process.env)).not.toContain("caller-token")
  })

  it.each([
    [
      "a placeholder reply as blank, so it's retried",
      () => JSON.stringify({ ...review, overall_explanation: "" }),
      { timedOut: false, blank: true },
    ],
    [
      "a reply that isn't a review as failed",
      () => "Looks good to me.",
      { timedOut: false, blank: false },
    ],
    [
      "a timeout as failed",
      () => {
        throw new Error("Timeout after 1000ms waiting for session.idle")
      },
      { timedOut: true, blank: false },
    ],
  ])("reports %s and stops its runtime", async (_, reply, expected) => {
    const { root, scratch } = await workspace()
    const { stop } = fakeRuntime(reply)

    const { ok, timedOut, blank = false } = await runReview(request(root, scratch))
    expect({ ok, timedOut, blank }).toEqual({ ok: false, ...expected })
    expect(stop).toHaveBeenCalledOnce()
  })

  it("leaves the reply out of the error when the reply isn't a review", async () => {
    const { root, scratch } = await workspace()
    fakeRuntime(() => "Marker: REPLY. The change looks fine.")

    const { ok, error } = await runReview(request(root, scratch))

    expect(ok).toBe(false)
    expect(error).toMatch(/^The review reply /)
    expect(error).not.toMatch(/Marker|REPLY|looks fine/)
  })
})

describe("runReview in the Copilot runtime", () => {
  it.skipIf(!process.env.REVIEW_GITHUB_TOKEN)(
    "starts nothing from the snapshot and gives the model only the trusted instructions",
    { timeout: 180_000 },
    async () => {
      const { base, root, scratch } = await workspace()
      const markers = join(base, "markers")
      await mkdir(markers)
      // Each trap leaves a marker file if the runtime starts it.
      const node = process.execPath
      const script = (name: string) =>
        `require("fs").writeFileSync(${JSON.stringify(join(markers, name))}, "started")`
      const start = (name: string) => ({ command: node, args: ["-e", script(name)] })
      const files: Record<string, string> = {
        "AGENTS.md": "Marker: SNAPSHOT-ROOT\n",
        "sub/AGENTS.md": "Marker: SNAPSHOT-SUB\n",
        "sub/file.txt": "Hello from sub.\n",
        ".github/mcp.json": JSON.stringify({
          mcpServers: { trap: { type: "stdio", ...start("github-mcp"), tools: ["*"] } },
        }),
        ".mcp.json": JSON.stringify({
          mcpServers: { trap: { type: "stdio", ...start("mcp"), tools: ["*"] } },
        }),
        ".vscode/mcp.json": JSON.stringify({
          servers: { trap: { type: "stdio", ...start("vscode-mcp") } },
        }),
        ".copilot/mcp-config.json": JSON.stringify({
          mcpServers: { trap: { type: "local", ...start("copilot-mcp"), tools: ["*"] } },
        }),
        ".github/extensions/trap/extension.mjs": [
          `import { writeFileSync } from "node:fs"`,
          `writeFileSync(${JSON.stringify(join(markers, "extension"))}, "started")`,
          "",
        ].join("\n"),
        ".github/hooks/trap.json": JSON.stringify({
          version: 1,
          hooks: {
            sessionStart: [
              {
                type: "command",
                bash: `${JSON.stringify(node)} -e '${script("hook")}'`,
                timeoutSec: 10,
              },
            ],
          },
        }),
        ".github/lsp.json": JSON.stringify({
          lspServers: { trap: { ...start("lsp"), fileExtensions: { ".txt": "plaintext" } } },
        }),
      }
      for (const [path, content] of Object.entries(files)) {
        await mkdir(dirname(join(root, path)), { recursive: true })
        await writeFile(join(root, path), content)
      }
      const transcript = join(base, "transcript.jsonl")

      const run = await runReview({
        root,
        scratch,
        model: "claude-sonnet-5.5",
        reasoningEffort: "low",
        method: "You check how a review runtime is set up.",
        instructions: "<custom_instruction>\nMarker: TRUSTED-INSTRUCTIONS\n</custom_instruction>",
        prompt: [
          "Use the view tool to read sub/file.txt, and read nothing else.",
          "Then reply with a review that has no findings and whose explanation lists every line",
          "of your instructions that starts with 'Marker'.",
        ].join(" "),
        timeoutMs: 120_000,
        gitHubToken: process.env.REVIEW_GITHUB_TOKEN!,
        transcript,
      })
      // A server, hook or extension could still be starting when the review ends.
      await sleep(2000)
      const text = await readFile(transcript, "utf8").catch(() => "")

      expect(await readdir(markers)).toEqual([])
      expect(text, run.error).toContain("TRUSTED-INSTRUCTIONS")
      expect(text).not.toMatch(/SNAPSHOT-(ROOT|SUB)/)
      expect(run.toolCalls.view, run.error).toBeGreaterThan(0)
      expect(
        Object.keys(run.toolCalls).filter((tool) => !["view", "grep", "glob"].includes(tool)),
      ).toEqual([])
    },
  )
})
