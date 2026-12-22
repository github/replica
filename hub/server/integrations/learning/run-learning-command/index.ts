import { constants } from "node:fs"
import { chmod, mkdtemp, open, readdir, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawn } from "node:child_process"

import { LearningCommandError } from "./errors.ts"

const passedVariables = new Set(["PATH", "HOME", "LANG", "LC_ALL", "TZ"])
const childVariables = [
  ...passedVariables,
  "COPILOT_GITHUB_TOKEN",
  "REPLICA_LEARNING_DATABASE_URL",
  "REPLICA_LEARNING_HUB_POSTGRES",
  "REPLICA_LEARNING_HUB_REQUIRE_IMPORT",
  "TMPDIR",
]
const bootstrap = `
  import { pathToFileURL } from "node:url";
  const allowed = new Set(${JSON.stringify(childVariables)});
  for (const name of Object.keys(process.env)) {
    if (!allowed.has(name)) delete process.env[name];
  }
  const [entryPoint, ...arguments_] = process.argv.slice(1);
  process.argv = [process.execPath, entryPoint, ...arguments_];
  await import(pathToFileURL(entryPoint).href);
`
const errorPattern = /^error \(([a-z_]+)\): (.+)$/m
const stopTimeoutMs = 1_000

function commandEnvironment(
  source: NodeJS.ProcessEnv,
  temporaryDirectory: string,
  githubToken?: string,
  learningDatabaseUrl?: string,
  requireImport = false,
) {
  const environment: NodeJS.ProcessEnv = { TMPDIR: temporaryDirectory }
  for (const [name, value] of Object.entries(source)) {
    if (value !== undefined && passedVariables.has(name)) {
      environment[name] = value
    }
  }
  if (githubToken) environment.COPILOT_GITHUB_TOKEN = githubToken
  if (learningDatabaseUrl) {
    environment.REPLICA_LEARNING_DATABASE_URL = learningDatabaseUrl
    environment.REPLICA_LEARNING_HUB_POSTGRES = "1"
    if (requireImport) environment.REPLICA_LEARNING_HUB_REQUIRE_IMPORT = "1"
  }
  return environment
}

/**
 * Tells whether signaling a process group failed only because nothing in it is
 * running anymore. macOS answers EPERM instead of ESRCH while the group's exited
 * processes wait to be cleaned up, so a finished command isn't mistaken for one
 * Hub couldn't stop.
 */
function isStoppedGroupError(error: unknown) {
  const code = (error as NodeJS.ErrnoException).code
  return code === "ESRCH" || (code === "EPERM" && process.platform === "darwin")
}

function stopProcessTree(pid: number | undefined) {
  if (pid === undefined) return
  try {
    process.kill(-pid, "SIGKILL")
  } catch (error) {
    if (!isStoppedGroupError(error)) throw error
  }
}

async function stopRemainingProcessGroup(pid: number | undefined) {
  if (pid === undefined) return
  stopProcessTree(pid)
  const deadline = Date.now() + stopTimeoutMs
  while (Date.now() < deadline) {
    try {
      process.kill(-pid, 0)
    } catch (error) {
      if (isStoppedGroupError(error)) return
      throw error
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10)
    })
  }
}

export async function runLearningCommand(
  arguments_: string[],
  {
    cliPath,
    directory,
    environment = process.env,
    errorLimit = 1024 * 1024,
    githubToken,
    learningDatabaseUrl,
    nodePath = process.execPath,
    outputLimit = 16 * 1024 * 1024,
    signal,
    timeoutMs = 60_000,
  }: {
    cliPath: string
    directory?: string
    environment?: NodeJS.ProcessEnv
    errorLimit?: number
    githubToken?: string
    learningDatabaseUrl?: string
    nodePath?: string
    outputLimit?: number
    signal?: AbortSignal
    timeoutMs?: number
  },
): Promise<unknown> {
  try {
    if (!(await stat(cliPath)).isFile()) throw new Error("The entry point is not a file.")
  } catch (error) {
    throw new LearningCommandError(
      "not_installed",
      "The replica-learning command is not installed here.",
      { cause: error },
    )
  }
  const temporaryDirectory = await mkdtemp(join(tmpdir(), "replica-learning-"))
  await chmod(temporaryDirectory, 0o700)
  try {
    const commandArguments = [...arguments_]
    let hasDirectory = false
    let requireImport = false
    if (learningDatabaseUrl) {
      let existingConfig: Buffer | undefined
      async function preserveExistingStore(directory: string) {
        let entries: string[]
        try {
          entries = await readdir(directory)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT") return
          throw error
        }
        if (entries.some((name) => name !== "postgres-config.json")) requireImport = true
        if (entries.includes("config.json") && entries.includes("postgres-config.json"))
          throw new LearningCommandError(
            "invalid_request",
            "Keep only one learning configuration for this repository.",
          )
        const name = entries.includes("postgres-config.json")
          ? "postgres-config.json"
          : entries.includes("config.json")
            ? "config.json"
            : undefined
        if (name) {
          const handle = await open(
            join(directory, name),
            constants.O_RDONLY | constants.O_NOFOLLOW,
          )
          try {
            const info = await handle.stat()
            if (!info.isFile() || info.nlink !== 1)
              throw new LearningCommandError(
                "invalid_request",
                "Learning configuration is invalid.",
              )
            existingConfig = await handle.readFile()
          } finally {
            await handle.close()
          }
        }
      }
      for (let index = 0; index < commandArguments.length; index += 1) {
        const argument = commandArguments[index]
        if (argument === "--dir") {
          if (hasDirectory)
            throw new LearningCommandError("invalid_request", "Give one learning directory.")
          const directory = commandArguments[index + 1]
          if (!directory || directory.startsWith("--"))
            throw new LearningCommandError("invalid_request", "The learning directory is missing.")
          await preserveExistingStore(directory)
          commandArguments[++index] = temporaryDirectory
          hasDirectory = true
        } else if (argument?.startsWith("--dir=")) {
          if (hasDirectory)
            throw new LearningCommandError("invalid_request", "Give one learning directory.")
          await preserveExistingStore(argument.slice("--dir=".length))
          commandArguments[index] = `--dir=${temporaryDirectory}`
          hasDirectory = true
        }
      }
      if (hasDirectory) {
        await writeFile(
          join(temporaryDirectory, "config.json"),
          existingConfig ??
            JSON.stringify({
              schemaVersion: "replica.learning-config/v1",
              memory: { provider: "postgres", ...(requireImport ? { requireImport: true } : {}) },
              consolidation: {
                options: {
                  signals: [
                    "visual_quality",
                    "accessibility",
                    "usability",
                    "content",
                    "interaction",
                  ],
                },
              },
            }),
          { mode: 0o600, flag: "wx" },
        )
      }
    }
    const literalSecrets = [learningDatabaseUrl, githubToken].filter((value): value is string =>
      Boolean(value),
    )
    const passwords: string[] = []
    let hideDiagnostics = false
    if (learningDatabaseUrl) {
      try {
        let url: URL
        try {
          url = new URL(learningDatabaseUrl)
        } catch {
          url = new URL(learningDatabaseUrl.replace("@/", "@replica-placeholder/"))
        }
        if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new Error()
        if (url.password) passwords.push(url.password, decodeURIComponent(url.password))
        for (const part of url.search.slice(1).split("&")) {
          const password = new URLSearchParams(part).get("password")
          if (password) passwords.push(password, part.slice(part.indexOf("=") + 1))
        }
      } catch {
        hideDiagnostics = true
      }
    }
    // Local installs can use "replica" as their password, so a password that is only part of
    // a public name like "replica.learning-config/v1" is not a credential. Successful output
    // keeps this stricter refusal rule; failure redaction below uses the same name boundaries.
    const passwordAlternatives = passwords
      .sort((first, second) => second.length - first.length)
      .map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("|")
    const passwordPattern = passwordAlternatives
      ? new RegExp(`(?<![\\w./-])(?:${passwordAlternatives})(?![\\w./-])`, "u")
      : null
    const redactionSecrets = [
      ...literalSecrets.map((secret) => ({ secret, standalone: false })),
      ...Array.from(new Set(passwords), (secret) => ({ secret, standalone: true })),
    ]
    function containsCredential(text: string) {
      if (githubToken && text.includes(githubToken)) return true
      if (learningDatabaseUrl && text.includes(learningDatabaseUrl)) return true
      return passwordPattern?.test(text) ?? false
    }
    // Only a password made of ASCII word characters can be part of a name like
    // "replica-learning". A label such as "password=" or a JSON key such as "pwd" marks what
    // follows it as a credential; "passwordHash" is a name, not a label.
    const passwordLabel = /(?:password|passwd|pwd)(?![a-z0-9])/i
    const passwordKey = /passw(?:or)?d|pwd/i
    /**
     * Replaces every known credential in failure output. A password match is kept only inside
     * an ASCII name, before any password label, and when no other credential overlaps it;
     * every other match is redacted. `passwordField` marks values under a password key.
     */
    function redact(value: string, passwordField = false) {
      const matches = redactionSecrets
        .map(({ secret, standalone }) => ({
          secret,
          keepable: standalone && !passwordField && /^\w+$/.test(secret),
          index: value.indexOf(secret),
        }))
        .filter(({ index }) => index !== -1)
      if (!matches.length) return value

      // A boundary is inside a name when ASCII word characters surround it, possibly joined
      // by separators; separators at a name's edge are punctuation. A full URL or token is
      // never part of a name. Linear scans keep large results within the stack and the
      // event loop responsive.
      let nameBefore: Uint8Array | undefined
      let nameAfter: Uint8Array | undefined
      let firstLabel = -1
      if (matches.some(({ keepable }) => keepable)) {
        const kinds = new Uint8Array(value.length)
        for (let index = 0; index < value.length; index += 1) {
          const character = value[index] ?? ""
          kinds[index] = /\w/.test(character) ? 2 : /[./-]/.test(character) ? 1 : 0
        }
        for (const { secret, keepable } of matches) {
          if (keepable) continue
          for (
            let index = value.indexOf(secret);
            index !== -1;
            index = value.indexOf(secret, index + 1)
          )
            kinds.fill(0, index, index + secret.length)
        }
        nameBefore = new Uint8Array(value.length + 1)
        nameAfter = new Uint8Array(value.length + 1)
        for (let index = 1; index <= value.length; index += 1)
          nameBefore[index] =
            kinds[index - 1] === 2 || (kinds[index - 1] === 1 && nameBefore[index - 1]) ? 1 : 0
        for (let index = value.length - 1; index >= 0; index -= 1)
          nameAfter[index] =
            kinds[index] === 2 || (kinds[index] === 1 && nameAfter[index + 1]) ? 1 : 0
        firstLabel = value.search(passwordLabel)
      }
      function isPartOfName(start: number, end: number) {
        if (!nameBefore || !nameAfter) return false
        if (firstLabel !== -1 && end > firstLabel) return false
        if ((value.charCodeAt(start - 1) || 0) > 0x7f || (value.charCodeAt(end) || 0) > 0x7f)
          return false
        return Boolean(
          (nameBefore[start] && nameAfter[start]) || (nameBefore[end] && nameAfter[end]),
        )
      }
      function nextOccurrence() {
        let next
        for (const match of matches) {
          if (match.index !== -1 && (!next || match.index < next.index)) next = match
        }
        if (!next) return undefined
        const occurrence = {
          start: next.index,
          end: next.index + next.secret.length,
          keepable: next.keepable,
        }
        next.index = value.indexOf(next.secret, next.index + 1)
        return occurrence
      }

      let redacted = ""
      let redactedThrough = 0
      let previousEnd = 0
      // Occurrences arrive in start order, so overlap needs only the furthest earlier end and
      // the next start. Overlapping credentials are always redacted together.
      for (let current = nextOccurrence(); current;) {
        const following = nextOccurrence()
        const { start, end } = current
        const overlaps = start < previousEnd || (following !== undefined && following.start < end)
        if (!current.keepable || overlaps || !isPartOfName(start, end)) {
          if (start >= redactedThrough)
            redacted += `${value.slice(redactedThrough, start)}[redacted]`
          redactedThrough = Math.max(redactedThrough, end)
        }
        previousEnd = Math.max(previousEnd, end)
        current = following
      }
      return redacted + value.slice(redactedThrough)
    }
    function redactResult(value: unknown, passwordField = false): unknown {
      if (typeof value === "string") return redact(value, passwordField)
      if (Array.isArray(value)) return value.map((item) => redactResult(item, passwordField))
      if (value && typeof value === "object")
        return Object.fromEntries(
          Object.entries(value).map(([key, item]) => [
            redact(key),
            redactResult(item, passwordField || passwordKey.test(key)),
          ]),
        )
      return value
    }
    return await new Promise<unknown>((resolve, reject) => {
      const child = spawn(
        nodePath,
        ["--input-type=module", "--eval", bootstrap, cliPath, ...commandArguments, "--json"],
        {
          cwd: directory ?? temporaryDirectory,
          detached: true,
          env: commandEnvironment(
            environment,
            temporaryDirectory,
            githubToken,
            hasDirectory ? learningDatabaseUrl : undefined,
            requireImport,
          ),
          stdio: ["ignore", "pipe", "pipe"],
        },
      )
      const output: Buffer[] = []
      const errors: Buffer[] = []
      const closed = new Promise<number | null>((resolve) => {
        child.once("close", resolve)
      })
      let outputBytes = 0
      let errorBytes = 0
      let settled = false
      async function fail(error: Error) {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal?.removeEventListener("abort", abort)
        try {
          await stopRemainingProcessGroup(child.pid)
        } catch (stopError) {
          error = new AggregateError(
            [error, stopError],
            "replica-learning failed and Hub could not stop its process group.",
            { cause: error },
          )
        }
        child.stdout.destroy()
        child.stderr.destroy()
        await Promise.race([
          closed,
          new Promise<void>((resolve) => {
            setTimeout(resolve, stopTimeoutMs)
          }),
        ])
        reject(error)
      }
      function abort() {
        void fail(
          signal?.reason instanceof Error
            ? signal.reason
            : new LearningCommandError("cancelled", "replica-learning was cancelled."),
        )
      }
      const timer = setTimeout(() => {
        void fail(
          new LearningCommandError(
            "timeout",
            `replica-learning did not finish within ${Math.ceil(timeoutMs / 1000)} seconds.`,
          ),
        )
      }, timeoutMs)
      signal?.addEventListener("abort", abort, { once: true })
      if (signal?.aborted) abort()
      child.once("error", (error) => {
        void fail(
          new LearningCommandError(
            "not_installed",
            "Node.js or the replica-learning command is not installed here.",
            { cause: error },
          ),
        )
      })
      child.stdout.on("data", (piece: Buffer) => {
        if (settled) return
        outputBytes += piece.length
        if (outputBytes > outputLimit) {
          void fail(
            new LearningCommandError(
              "output_too_large",
              "replica-learning wrote more output than Hub accepts, so Hub stopped it.",
            ),
          )
          return
        }
        output.push(piece)
      })
      child.stderr.on("data", (piece: Buffer) => {
        if (settled) return
        errorBytes += piece.length
        if (errorBytes > errorLimit) {
          void fail(
            new LearningCommandError(
              "output_too_large",
              "replica-learning wrote more error output than Hub accepts, so Hub stopped it.",
            ),
          )
          return
        }
        errors.push(piece)
      })
      void closed.then(async (code) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal?.removeEventListener("abort", abort)
        try {
          await stopRemainingProcessGroup(child.pid)
        } catch (error) {
          reject(
            new LearningCommandError(
              "learning_failed",
              "Hub could not stop the replica-learning process group.",
              { cause: error },
            ),
          )
          return
        }
        const stdout = Buffer.concat(output).toString("utf8")
        if (code !== 0) {
          if (hideDiagnostics) {
            reject(new LearningCommandError("learning_failed", "replica-learning failed."))
            return
          }
          const stderr = redact(Buffer.concat(errors).toString("utf8").trim())
          const match = errorPattern.exec(stderr)
          let result: unknown
          if (stdout.trim()) {
            try {
              result = redactResult(JSON.parse(stdout))
            } catch {
              result = undefined
            }
          }
          reject(
            new LearningCommandError(
              match?.[1] ?? (code === 2 ? "invalid_request" : "learning_failed"),
              match?.[2]?.trim() ||
                stderr.split("\n")[0]?.replace(/^error:\s*/, "") ||
                "replica-learning failed.",
              { result },
            ),
          )
          return
        }
        try {
          if (hideDiagnostics && hasDirectory) throw new Error()
          // A successful result can carry signed evidence. Refuse it rather than changing it.
          const result: unknown = JSON.parse(
            stdout,
            literalSecrets.length || passwordPattern
              ? (key, value: unknown) => {
                  if (
                    containsCredential(key) ||
                    (typeof value === "string" && containsCredential(value))
                  )
                    throw new Error()
                  return value
                }
              : undefined,
          )
          resolve(result)
        } catch {
          reject(
            new LearningCommandError(
              "unreadable_output",
              "replica-learning returned output Hub could not read.",
            ),
          )
        }
      })
    })
  } finally {
    await rm(temporaryDirectory, { force: true, recursive: true })
  }
}
