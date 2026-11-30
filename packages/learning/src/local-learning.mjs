import { execFile, spawn } from "node:child_process"
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto"
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, writeSync } from "node:fs"
import { lstat, mkdir, open, readdir, rename, unlink } from "node:fs/promises"
import { createConnection, createServer } from "node:net"
import { hostname } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { LearningError } from "./errors.mjs"
import { NO_FOLLOW } from "./providers/files.mjs"
import { createFileLock } from "./providers/lock.mjs"
import { postgresDestination } from "./providers/postgres-database.mjs"

const SCRIPT = fileURLToPath(new URL("../bin/replica-learning.mjs", import.meta.url))
// Enterprise Managed Users have logins like jdoe_acme, so an underscore is allowed.
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,98}[A-Za-z0-9])?$/
// A person may take a while to read a learning, so a form waits longer than a call.
export const FORM_TIMEOUT_MS = 30 * 60 * 1000
// EX_TEMPFAIL distinguishes a deferred run from a completed analysis.
export const ANALYSIS_DEFERRED_EXIT_CODE = 75
export const ANALYSIS_MORE_WORK_EXIT_CODE = 74
const ANALYSIS_START_INTERVAL_MS = 10_000
const ANALYSIS_START_WINDOW_MS = 60 * 60 * 1000
const ANALYSIS_STARTS_PER_WINDOW = 60
const DONE = { accept: "accepted", reject: "rejected", apply: "applied", dismiss: "dismissed" }
const MODULE = import.meta.url
const LAUNCH = `import(process.argv[1]).then(({runQueuedAnalysis}) =>
  runQueuedAnalysis(process.argv[2], process.argv[3], process.argv[4], process.argv.slice(5)))
  .then((code) => { process.exitCode = code })
  .catch(() => { console.error("Background learning analysis failed."); process.exitCode = 1 })`
const LAUNCH_DEFERRED = `import(process.argv[1]).then(({runDeferredAnalysis}) =>
  runDeferredAnalysis(process.argv[2]))
  .catch(() => { console.error("The deferred learning scheduler failed."); process.exitCode = 1 })`

/**
 * Starts `replica-learning analyze` as its own process, so it finishes even when the
 * agent session that asked for it ends first. Its output goes to analysis.log in the
 * data directory, so a person can see what it did and what Copilot usage it spent.
 *
 * A detached middle process keeps it running if Copilot CLI stops the server's process
 * tree when the session ends. It relays the exit status while the server is alive.
 *
 * @param {{ cwd: string, env: object, dataDirectory: string, args: string[] }} options
 */
export async function startAnalysis({
  cwd,
  env,
  dataDirectory,
  args,
  waitForSlot = false,
  alreadyQueued = false,
}) {
  await mkdir(dataDirectory, { recursive: true, mode: 0o700 })
  const environment = environmentDigest(env)
  const key = createHash("sha256")
    .update(JSON.stringify([hostname(), cwd, args, environment]))
    .digest("hex")
  const lock = queueLock(dataDirectory, key)
  let startingToken
  let deadline = 0
  let queued = alreadyQueued
  for (;;) {
    const result = await lock.run(async () => {
      const state = (await readQueue(dataDirectory, key)) ?? { generation: 0 }
      if (!queued) state.generation++
      queued = true
      if (state.host === hostname() && isAlive(state.pid) && state.token) {
        if (!state.port) {
          if (state.token !== startingToken) {
            startingToken = state.token
            deadline = Date.now() + 10_000
          }
          if (Date.now() < deadline) {
            await writeQueue(dataDirectory, key, state)
            return { waiting: 50 }
          }
        }
        if (state.port) {
          const status = await workerStatus(state.port, state.token)
          if (status === "active") {
            await writeQueue(dataDirectory, key, state)
            return { child: true }
          }
          if (status === "unknown") {
            await writeQueue(dataDirectory, key, state)
            throw new LearningError(
              "conflict",
              "Could not verify the background analysis worker. Try again later.",
            )
          }
        }
      }
      // Wait before spawning so a burst cannot create unlimited detached workers.
      const wait = await reserveAnalysisStart(dataDirectory, Date.now())
      if (wait) {
        if (!waitForSlot) state.pending = { cwd, args, environment }
        await writeQueue(dataDirectory, key, state)
        return waitForSlot ? { waiting: Math.min(wait, 1000) } : { deferred: true }
      }
      const token = randomUUID()
      delete state.pid
      delete state.host
      delete state.port
      state.token = token
      await writeQueue(dataDirectory, key, state)
      const log = openPrivateAppend(dataDirectory, "analysis.log")
      try {
        const child = spawn(
          process.execPath,
          ["-e", LAUNCH, MODULE, dataDirectory, key, token, ...args],
          { cwd, env, detached: true, stdio: ["ignore", log, log] },
        )
        child.on("error", () => {})
        child.unref()
        if (!child.pid) throw new Error("Could not start the analysis worker.")
        state.pid = child.pid
        state.host = hostname()
        await writeQueue(dataDirectory, key, state)
        return { child }
      } finally {
        closeSync(log)
      }
    })
    if (result.deferred) return deferAnalysis({ cwd, env, dataDirectory, args, key })
    if (!result.waiting) return result.child
    await new Promise((resolve) => setTimeout(resolve, result.waiting))
  }
}

function environmentDigest(env) {
  // Match the execution environment without writing credentials to the queue.
  const entries = Object.entries(env)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => [key, String(value)])
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  return createHash("sha256").update(JSON.stringify(entries)).digest("hex")
}

/** Requeue interrupted deferred work only under its original execution and grant scope. */
export async function recoverDeferredAnalyses({ cwd, env, dataDirectory, scopeArgs }) {
  let files
  try {
    files = await readdir(dataDirectory)
  } catch (error) {
    if (error.code === "ENOENT") return
    throw error
  }
  const environment = environmentDigest(env)
  for (const file of files) {
    const match = /^analysis-queue-([0-9a-f]{64})\.json$/.exec(file)
    if (!match) continue
    const key = match[1]
    const state = await queueLock(dataDirectory, key).run(() => readQueue(dataDirectory, key))
    const pending = state?.pending
    if (
      !pending ||
      pending.cwd !== cwd ||
      pending.environment !== environment ||
      !Array.isArray(pending.args) ||
      !scopeArgs.every((arg, index) => pending.args[index] === arg)
    )
      continue
    const expectedKey = createHash("sha256")
      .update(JSON.stringify([hostname(), cwd, pending.args, environment]))
      .digest("hex")
    if (expectedKey !== key) continue
    const suffix = pending.args.slice(scopeArgs.length)
    if (
      !(suffix.length === 1 && suffix[0] === "--wait") &&
      !(
        suffix.length === 4 &&
        suffix[0] === "--commit" &&
        /^[0-9a-f]{40,64}$/.test(suffix[1]) &&
        suffix[2] === "--require-session-evaluation" &&
        suffix[3] === "--wait"
      )
    )
      continue
    await deferAnalysis({ cwd, env, dataDirectory, args: pending.args, key }, true)
  }
}

async function deferAnalysis(job, waitForScheduler = false) {
  const { dataDirectory } = job
  const scheduler = deferredSchedulerKey()
  const lock = queueLock(dataDirectory, scheduler)
  let startupDeadline = Date.now() + 10_000
  let invalidations = 0
  for (;;) {
    const result = await lock.run(async () => {
      const state = (await readQueue(dataDirectory, scheduler)) ?? { generation: 0 }
      if (state.host === hostname() && isAlive(state.pid) && state.token) {
        if (state.port) return { port: state.port, token: state.token, pid: state.pid }
        if (Number.isSafeInteger(state.startedAt) && Date.now() < state.startedAt + 10_000)
          return { waiting: true }
      }
      const wait = await reserveAnalysisStart(dataDirectory, Date.now(), "scheduler")
      if (wait && waitForScheduler) return { waiting: Math.min(wait, 1000), rateLimited: true }
      if (wait)
        throw new LearningError(
          "conflict",
          "The deferred analysis scheduler cannot restart yet. A later submission can retry.",
        )
      state.token = randomUUID()
      state.startedAt = Date.now()
      delete state.port
      delete state.pid
      delete state.host
      await writeQueue(dataDirectory, scheduler, state)
      const log = openPrivateAppend(dataDirectory, "analysis.log")
      try {
        const child = spawn(process.execPath, ["-e", LAUNCH_DEFERRED, MODULE, dataDirectory], {
          cwd: job.cwd,
          env: job.env,
          detached: true,
          stdio: ["ignore", log, log],
        })
        child.on("error", () => {})
        child.unref()
        if (!child.pid) throw new Error("Could not start the deferred analysis scheduler.")
        state.pid = child.pid
        state.host = hostname()
        await writeQueue(dataDirectory, scheduler, state)
        return { waiting: true }
      } finally {
        closeSync(log)
      }
    })
    if (result.port) {
      try {
        await sendDeferred(result.port, result.token, job)
        return true
      } catch (error) {
        if (
          ++invalidations > 1 ||
          (error.code !== "ECONNREFUSED" && error.code !== "SCHEDULER_UNTRUSTED")
        )
          throw error
        await lock.run(async () => {
          const state = await readQueue(dataDirectory, scheduler)
          if (
            state?.pid === result.pid &&
            state.host === hostname() &&
            state.port === result.port &&
            state.token === result.token
          ) {
            delete state.pid
            delete state.host
            delete state.port
            delete state.token
            delete state.startedAt
            await writeQueue(dataDirectory, scheduler, state)
          }
        })
        continue
      }
    }
    if (result.rateLimited) startupDeadline = Date.now() + 10_000
    if (Date.now() >= startupDeadline)
      throw new LearningError("conflict", "The deferred analysis scheduler did not start.")
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, result.waiting === true ? 50 : result.waiting)
      if (waitForScheduler) timer.unref()
    })
  }
}

function sendDeferred(port, token, job) {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: "127.0.0.1", port })
    socket.setEncoding("utf8")
    const clientNonce = randomUUID()
    let response = ""
    let authenticated = false
    let done = false
    function finish(error) {
      if (done) return
      done = true
      socket.destroy()
      if (error) reject(error)
      else resolve()
    }
    socket.setTimeout(5000, () => finish(new Error("Deferred analysis scheduler timed out.")))
    socket.on("connect", () => socket.write(`${JSON.stringify({ clientNonce })}\n`))
    socket.on("data", (chunk) => {
      response += chunk.toString()
      const newline = response.indexOf("\n")
      if (newline < 0 && response.length <= 256) return
      const line = response.slice(0, newline)
      response = response.slice(newline + 1)
      if (authenticated && line === "queued") {
        finish()
      } else {
        let challenge
        try {
          challenge = JSON.parse(line)
        } catch {
          challenge = null
        }
        // A stale port can belong to another process, so verify it before sending the job.
        if (
          authenticated ||
          challenge?.clientNonce !== clientNonce ||
          !/^[0-9a-f-]{36}$/.test(challenge?.serverNonce) ||
          !validMac(token, `server ${clientNonce} ${challenge.serverNonce}`, challenge?.proof)
        ) {
          const error = new Error("Could not verify the deferred analysis scheduler.")
          error.code = "SCHEDULER_UNTRUSTED"
          return finish(error)
        }
        authenticated = true
        const payload = JSON.stringify(job)
        const mac = schedulerMac(token, `job ${clientNonce} ${challenge.serverNonce} ${payload}`)
        socket.write(`${JSON.stringify({ payload, mac })}\n`)
      }
    })
    socket.on("error", finish)
    socket.on("end", () => finish(new Error("Deferred analysis scheduler closed the connection.")))
  })
}

function schedulerMac(token, text) {
  return createHmac("sha256", token).update(text).digest("hex")
}

function validMac(token, text, mac) {
  if (typeof mac !== "string" || !/^[0-9a-f]{64}$/.test(mac)) return false
  return timingSafeEqual(Buffer.from(schedulerMac(token, text), "hex"), Buffer.from(mac, "hex"))
}

/** Keep rate-limited work alive after the MCP server exits without spawning a worker per call. */
export async function runDeferredAnalysis(directory) {
  const scheduler = deferredSchedulerKey()
  const lock = queueLock(directory, scheduler)
  // Keep the scheduler token in its private queue rather than the process arguments.
  const initial = await lock.run(async () => readQueue(directory, scheduler))
  if (
    !initial ||
    initial.pid !== process.pid ||
    initial.host !== hostname() ||
    typeof initial.token !== "string" ||
    !/^[0-9a-f-]{36}$/.test(initial.token)
  )
    return
  const token = initial.token
  const pending = new Map()
  let running = false
  let closing = false
  let idle
  const server = createServer((socket) => {
    let request = ""
    const serverNonce = randomUUID()
    let clientNonce
    socket.setEncoding("utf8")
    socket.setTimeout(5000, () => socket.destroy())
    socket.on("error", () => socket.destroy())
    socket.on("data", (chunk) => {
      request += chunk.toString()
      if (request.length > 4 * 1024 * 1024) return socket.destroy()
      while (true) {
        const newline = request.indexOf("\n")
        if (newline < 0) return
        const line = request.slice(0, newline)
        request = request.slice(newline + 1)
        try {
          if (!clientNonce) {
            const challenge = JSON.parse(line)
            if (!/^[0-9a-f-]{36}$/.test(challenge?.clientNonce)) return socket.end("no\n")
            clientNonce = challenge.clientNonce
            socket.write(
              `${JSON.stringify({
                clientNonce,
                serverNonce,
                proof: schedulerMac(token, `server ${clientNonce} ${serverNonce}`),
              })}\n`,
            )
            continue
          }
          const { payload, mac } = JSON.parse(line)
          if (
            typeof payload !== "string" ||
            !validMac(token, `job ${clientNonce} ${serverNonce} ${payload}`, mac)
          )
            return socket.end("no\n")
          const job = JSON.parse(payload)
          if (
            closing ||
            job.dataDirectory !== directory ||
            typeof job.cwd !== "string" ||
            !Array.isArray(job.args) ||
            job.args.some((arg) => typeof arg !== "string") ||
            !job.env ||
            typeof job.env !== "object" ||
            !/^[0-9a-f]{64}$/.test(job.key) ||
            (pending.size >= 1000 && !pending.has(job.key))
          )
            return socket.end("no\n")
          pending.set(job.key, job)
          socket.end("queued\n")
          clearTimeout(idle)
          void drain()
          return
        } catch {
          socket.end("no\n")
          return
        }
      }
    })
  })
  async function drain() {
    if (running) return
    running = true
    while (pending.size) {
      const [key, job] = pending.entries().next().value
      pending.delete(key)
      try {
        await startAnalysis({ ...job, waitForSlot: true, alreadyQueued: true })
      } catch {
        console.error("Deferred analysis did not start. A later submission can retry.")
      }
    }
    running = false
    idle = setTimeout(
      () => {
        void lock.run(async () => {
          if (running || pending.size) return
          closing = true
          const state = await readQueue(directory, scheduler)
          if (state?.token === token && state.pid === process.pid) {
            delete state.pid
            delete state.host
            delete state.port
            delete state.token
            delete state.startedAt
            await writeQueue(directory, scheduler, state)
          }
          server.close()
        })
      },
      2 * 60 * 1000,
    )
  }
  await new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  const claimed = await lock.run(async () => {
    const state = await readQueue(directory, scheduler)
    if (!state || state.token !== token || state.pid !== process.pid || state.host !== hostname())
      return false
    state.port = server.address().port
    await writeQueue(directory, scheduler, state)
    return true
  })
  if (!claimed) return new Promise((resolve) => server.close(resolve))
  void drain()
  await new Promise((resolve) => server.once("close", resolve))
}

function deferredSchedulerKey() {
  return `deferred-scheduler-${createHash("sha256").update(hostname()).digest("hex")}`
}

function queueLock(directory, key) {
  return createFileLock({ path: path.join(directory, `analysis-queue-${key}.lock`) })
}

function isAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === "EPERM"
  }
}

// A PID alone can belong to a different process after a reboot or PID reuse.
function workerStatus(port, token) {
  if (!Number.isInteger(port) || port < 1 || port > 65535 || typeof token !== "string")
    return Promise.resolve("dead")
  return new Promise((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port })
    let response = ""
    let done = false
    function finish(status) {
      if (done) return
      done = true
      socket.destroy()
      resolve(status)
    }
    socket.setTimeout(2000, () => finish("unknown"))
    socket.on("connect", () => socket.write(`${token}\n`))
    socket.on("data", (chunk) => {
      response += chunk.toString()
      if (response.includes("\n") || response.length > 64)
        finish(response === `ok ${token}\n` ? "active" : "dead")
    })
    socket.on("end", () => finish("dead"))
    socket.on("error", (error) => finish(error.code === "ECONNREFUSED" ? "dead" : "unknown"))
  })
}

async function readQueue(directory, key) {
  const file = path.join(directory, `analysis-queue-${key}.json`)
  let handle
  try {
    const before = await lstat(file)
    handle = await open(file, constants.O_RDONLY | NO_FOLLOW)
    const after = await handle.stat()
    if (
      !before.isFile() ||
      before.nlink !== 1 ||
      !after.isFile() ||
      after.nlink !== 1 ||
      before.ino !== after.ino ||
      before.dev !== after.dev ||
      (process.getuid && after.uid !== process.getuid())
    )
      throw new LearningError("storage_corrupt", `${file} is not a private file.`)
    const state = JSON.parse(await handle.readFile("utf8"))
    if (!Number.isSafeInteger(state.generation) || state.generation < 0)
      throw new LearningError("storage_corrupt", `${file} has an invalid generation.`)
    return state
  } catch (error) {
    if (error.code === "ENOENT") return null
    throw error
  } finally {
    await handle?.close()
  }
}

async function writeQueue(directory, key, state) {
  const file = path.join(directory, `analysis-queue-${key}.json`)
  const temporary = path.join(directory, `analysis-queue-${key}-${randomUUID()}.tmp`)
  const handle = await open(
    temporary,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
    0o600,
  )
  try {
    await handle.writeFile(JSON.stringify(state))
    await handle.close()
    await readQueue(directory, key)
    await rename(temporary, file)
  } finally {
    await handle.close().catch(() => {})
    await unlink(temporary).catch((error) => {
      if (error.code !== "ENOENT") throw error
    })
  }
}

/** Reserve a shared automatic-analysis start, or return the wait for the next one. */
export async function reserveAnalysisStart(directory, now, kind = "worker") {
  if (kind !== "worker" && kind !== "run" && kind !== "scheduler")
    throw new Error("Invalid analysis start kind.")
  const key = `rate-${kind}`
  return queueLock(directory, key).run(async () => {
    const state = (await readQueue(directory, key)) ?? { generation: 0, starts: [] }
    if (
      !Array.isArray(state.starts) ||
      state.starts.length > ANALYSIS_STARTS_PER_WINDOW ||
      state.starts.some(
        (at, index) =>
          !Number.isSafeInteger(at) || at < 0 || (index > 0 && at < state.starts[index - 1]),
      )
    )
      throw new LearningError("storage_corrupt", "The automatic analysis start history is invalid.")
    const starts = state.starts.filter((at) => at > now - ANALYSIS_START_WINDOW_MS)
    const intervalWait = starts.length ? starts.at(-1) + ANALYSIS_START_INTERVAL_MS - now : 0
    const windowWait =
      starts.length >= ANALYSIS_STARTS_PER_WINDOW ? starts[0] + ANALYSIS_START_WINDOW_MS - now : 0
    const wait = Math.max(0, intervalWait, windowWait)
    if (wait) return wait
    state.starts = [...starts, now]
    await writeQueue(directory, key, state)
    return 0
  })
}

/** Drain saved submissions independently of the MCP server that scheduled them. */
export async function runQueuedAnalysis(directory, key, token, args) {
  if (!/^[0-9a-f]{64}$/.test(key)) throw new Error("Invalid analysis queue key.")
  if (typeof token !== "string" || !/^[0-9a-f-]{36}$/.test(token))
    throw new Error("Invalid analysis worker token.")
  const server = createServer((socket) => {
    let request = ""
    socket.setTimeout(2000, () => socket.destroy())
    socket.on("error", () => socket.destroy())
    socket.on("data", (chunk) => {
      request += chunk.toString()
      if (request.includes("\n") || request.length > 64)
        socket.end(request === `${token}\n` ? `ok ${token}\n` : "no\n")
    })
  })
  await new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  try {
    const lock = queueLock(directory, key)
    let generation
    const claimed = await lock.run(async () => {
      const state = await readQueue(directory, key)
      if (!state || state.token !== token || state.pid !== process.pid || state.host !== hostname())
        return false
      state.pid = process.pid
      state.host = hostname()
      state.port = server.address().port
      generation = state.generation
      await writeQueue(directory, key, state)
      return true
    })
    if (!claimed) return 0
    for (;;) {
      const code = await new Promise((resolve) => {
        const child = spawn(
          process.execPath,
          [SCRIPT, "analyze", ...args, "--automatic-analysis"],
          {
            detached: true,
            stdio: "inherit",
          },
        )
        child.once("error", () => resolve(1))
        child.once("close", (result) => resolve(result ?? 1))
      })
      const next = await lock.run(async () => {
        const state = await readQueue(directory, key)
        if (
          !state ||
          state.pid !== process.pid ||
          state.host !== hostname() ||
          state.token !== token
        )
          return false
        if (code === ANALYSIS_MORE_WORK_EXIT_CODE || state.generation > generation) {
          generation = state.generation
          return true
        }
        if (code === 0 && state.pending?.environment === environmentDigest(process.env))
          delete state.pending
        delete state.pid
        delete state.host
        delete state.port
        delete state.token
        await writeQueue(directory, key, state)
        return false
      })
      if (!next) return code
    }
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

/**
 * Adds one analysis run to activity.jsonl in the data directory. A local Hub reads it
 * to show the same daily activity grid that Hub's own runs fill in.
 *
 * @param {string} dataDirectory
 * @param {{
 *   startedAt: string,
 *   state: "succeeded" | "failed",
 *   commentsConsidered: number,
 *   commentsLabeled: number,
 *   suggestions: number,
 * }} run
 */
export function recordActivity(dataDirectory, run) {
  const file = openPrivateAppend(dataDirectory, "activity.jsonl")
  try {
    writeSync(file, `${JSON.stringify(run)}\n`)
  } finally {
    closeSync(file)
  }
}

/** Describes the configured destination before asking a person to share chats. */
export function learningStorageLocation(environment, manifest) {
  const choice = environment.config.memory?.provider ?? "sqlite"
  if (choice === "postgres") {
    let destination
    try {
      destination = postgresDestination(
        environment.env?.REPLICA_LEARNING_DATABASE_URL,
        environment.env ?? process.env,
      )
    } catch (error) {
      if (error instanceof LearningError && error.code === "invalid_input") return undefined
      throw error
    }
    if (!destination.database) return undefined
    const endpoint = destination.socket
      ? "through a local Unix socket"
      : destination.externalCalls[0]
        ? `at ${destination.externalCalls[0]}`
        : null
    return endpoint
      ? `PostgreSQL database ${destination.database} ${endpoint} (replica_learning schema)`
      : undefined
  }
  if (choice === "jsonl")
    return `JSON Lines files under ${path.join(environment.dataDirectory, "v1")}`
  if (choice === "in-memory") return "an in-memory store that is cleared when the MCP server stops"
  if (choice === "sqlite" || choice?.builtin === "sqlite") {
    const file = choice === "sqlite" ? "learning.sqlite" : choice.file
    return `SQLite file ${path.join(environment.dataDirectory, file)}`
  }
  if (typeof choice?.module === "string" && manifest?.storage?.location) {
    const externalCalls = manifest.externalCalls ?? []
    return `${manifest.name} provider stores data at ${manifest.storage.location}${
      externalCalls.length ? ` and sends data to ${externalCalls.join(", ")}` : ""
    }`
  }
  return undefined
}

/** Opens a data directory file for appending, refusing one that isn't ours alone. */
function openPrivateAppend(dataDirectory, name) {
  mkdirSync(dataDirectory, { recursive: true, mode: 0o700 })
  const filePath = path.join(dataDirectory, name)
  function notPrivate() {
    return new Error(`${filePath} is not a private file.`)
  }
  const before = lstatSync(filePath, { throwIfNoEntry: false })
  if (before && (!before.isFile() || before.nlink !== 1)) throw notPrivate()
  let file
  try {
    file = openSync(
      filePath,
      constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | NO_FOLLOW,
      0o600,
    )
    const [entry, stats] = [lstatSync(filePath), fstatSync(file)]
    const owner = process.getuid?.()
    function sameFile(left, right) {
      return left.ino === right.ino && left.dev === right.dev
    }
    if (
      !entry.isFile() ||
      !stats.isFile() ||
      entry.nlink !== 1 ||
      stats.nlink !== 1 ||
      !sameFile(entry, stats) ||
      (before && !sameFile(before, entry)) ||
      (owner !== undefined && stats.uid !== owner)
    )
      throw notPrivate()
    return file
  } catch (error) {
    if (file !== undefined) closeSync(file)
    if (error?.code === "ELOOP" || error?.code === "EISDIR") throw notPrivate()
    throw error
  }
}

/** The GitHub CLI's signed-in login, to fill in a form for the person. */
export async function signedInLogin(env) {
  try {
    const { stdout } = await promisify(execFile)("gh", ["api", "user", "--jq", ".login"], {
      env,
      timeout: 5000,
    })
    const login = stdout.trim()
    return LOGIN.test(login) ? login : undefined
  } catch {
    return undefined
  }
}

/**
 * Asks the person, not the agent, whether this repository may learn from their chats.
 * The client shows the form to the person and sends their answer straight back, so an
 * agent can neither see nor fill it in. Returns null unless the person agreed. A login
 * that isn't valid is asked for again rather than taken as a no, because the server
 * remembers a no for the rest of the session.
 *
 * @param {(params: object) => Promise<{ action: string, content?: object }>} elicit
 * @param {{
 *   repository: string, storageLocation: string, login?: string,
 *   processorDestinations?: string[],
 *   screenshotsAvailable?: boolean,
 *   grantManagement?: string[],
 * }} details
 */
export async function askConsent(
  elicit,
  {
    repository,
    storageLocation,
    processorDestinations = [],
    login,
    screenshotsAvailable = true,
    grantManagement = [],
  },
) {
  let problem = ""
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const answer = await elicit(
      consentForm(
        repository,
        storageLocation,
        processorDestinations,
        login,
        problem,
        grantManagement,
        screenshotsAvailable,
      ),
    )
    if (answer.action !== "accept" || answer.content?.allow !== true) return null
    const person = loginOf(answer.content.login)
    if (person) return { login: person, screenshots: answer.content.screenshots === true }
    problem = `"${String(answer.content.login ?? "").slice(0, 100)}" isn't a GitHub login. Enter it as it appears on github.com, such as ana-designer.\n\n`
  }
  throw new LearningError(
    "invalid_input",
    "The person didn't enter a valid GitHub login. Call the tool again to show the form again.",
  )
}

function consentForm(
  repository,
  storageLocation,
  processorDestinations,
  login,
  problem,
  grantManagement,
  screenshotsAvailable,
) {
  return {
    message: [
      `${problem}Learn from your feedback in Copilot chats for ${repository}?`,
      "",
      `Each chat's messages are kept in ${storageLocation}. So are the Pick & polish notes you ask Copilot to fix, with their follow-ups and Copilot's replies. In the background, Copilot looks for feedback that repeats across chats and suggests it as a learning. When the agent reports which learnings a commit used, Copilot also reads that commit's changes to score them. That uses your Copilot sign-in and counts toward your Copilot usage.`,
      "",
      "Configured processing:",
      ...(processorDestinations.length
        ? processorDestinations.map((destination) => `- ${destination}`)
        : ["- No external processor destination is declared."]),
      "",
      "Only learnings you accept reach an agent.",
      ...grantManagement,
    ].join("\n"),
    requestedSchema: {
      type: "object",
      properties: {
        allow: { type: "boolean", title: "Learn from my chats in this repository", default: true },
        ...(screenshotsAvailable
          ? {
              screenshots: {
                type: "boolean",
                title:
                  "Also let Copilot look at before and after screenshots when it scores a learning",
                default: false,
              },
            }
          : {}),
        login: {
          type: "string",
          title: "Your GitHub login",
          description: "Recorded as the person who agreed.",
          ...(login ? { default: login } : {}),
        },
      },
      required: ["allow", "login"],
    },
  }
}

/**
 * Walks the person through each suggested learning and each suggested update, one form
 * at a time, and records only what they choose. Closing a form stops the review; what
 * was already decided stays decided.
 *
 * @param {(params: object) => Promise<{ action: string, content?: object }>} elicit
 * @param {{
 *   repository: string,
 *   login?: string,
 *   proposals: Array<{
 *     id: string, title?: string, content: string, themeKey?: string,
 *     appliesTo?: Array<{ kind: string, ref: string }>,
 *     proposal?: {
 *       lifecycle?: { action: string, targets?: string[] },
 *       rationale?: {
 *         recurrence?: string, contradictions?: string,
 *         expectedBenefit?: string, falsification?: string,
 *       },
 *     },
 *     support?: {
 *       distinctEpisodes: number, distinctPrototypes: number,
 *       distinctReviewers: number, distinctBuilds: number,
 *     },
 *     evidence?: Array<{
 *       eventIds: string[], episodeId: string,
 *       source?: {
 *         sessionId?: string, prototypeId?: string,
 *         buildNumber?: number, commentId?: string,
 *       },
 *     }>,
 *     contradictions?: Array<{
 *       eventIds: string[], episodeId: string,
 *       source?: {
 *         sessionId?: string, prototypeId?: string,
 *         buildNumber?: number, commentId?: string,
 *       },
 *     }>,
 *     evidenceCommand?: string,
 *   }>,
 *   updates: Array<{
 *     id: string, issue: string, title?: string, content: string,
 *     current: { title?: string, content: string },
 *   }>,
 *   decide(choice: object): Promise<boolean | void>,
 *   isCurrent?(id: string): Promise<boolean>,
 * }} review
 */
export async function reviewWithPerson(
  elicit,
  { repository, login, proposals, updates, decide, isCurrent },
) {
  const items = [
    ...proposals.map((proposal) => {
      const lifecycle = proposal.proposal?.lifecycle
      const rationale = proposal.proposal?.rationale
      const support = proposal.support
      function references(references) {
        return references.map((reference) => {
          const source = reference.source ?? {}
          const where =
            source.sessionId === undefined
              ? `prototype ${source.prototypeId ?? "?"} Build ${source.buildNumber ?? "?"} comment ${source.commentId ?? "?"}`
              : `session ${source.sessionId}`
          return `${reference.eventIds.join(", ")} in ${reference.episodeId}: ${where}`
        })
      }
      const evidence = references(proposal.evidence ?? [])
      const contradictions = references(proposal.contradictions ?? [])
      return {
        id: proposal.id,
        heading: "Suggested learning",
        body: [
          `Learning ID: ${proposal.id}`,
          ...(proposal.title ? [proposal.title, ""] : []),
          proposal.content,
          ...(proposal.themeKey ? ["", `Theme: ${proposal.themeKey}`] : []),
          ...(proposal.appliesTo?.length
            ? [
                "",
                `Applies to: ${proposal.appliesTo.map(({ kind, ref }) => `${kind} ${ref}`).join("; ")}`,
              ]
            : []),
          ...(support
            ? [
                "",
                `Support: ${support.distinctEpisodes} feedback sources, ${support.distinctPrototypes} prototypes, ${support.distinctReviewers} reviewers, ${support.distinctBuilds} Builds`,
              ]
            : []),
          ...(rationale?.recurrence ? ["", `Why: ${rationale.recurrence}`] : []),
          ...(rationale?.contradictions ? [`Disagreement: ${rationale.contradictions}`] : []),
          ...(rationale?.expectedBenefit ? [`Expected benefit: ${rationale.expectedBenefit}`] : []),
          ...(rationale?.falsification
            ? [`How we would know it is wrong: ${rationale.falsification}`]
            : []),
          ...(evidence.length ? ["", "Evidence:", ...evidence] : []),
          ...(contradictions.length ? ["", "Contradicting evidence:", ...contradictions] : []),
          ...(proposal.evidenceCommand
            ? ["", "Look up the full evidence before deciding:", proposal.evidenceCommand]
            : []),
          // Accepting can retire other learnings, so the person sees which ones.
          ...(lifecycle?.targets?.length
            ? ["", `Accepting it replaces: ${lifecycle.targets.join(", ")} (${lifecycle.action})`]
            : []),
        ],
        choices: [
          { const: "accept", title: "Accept: agents follow it from now on" },
          { const: "reject", title: "Reject" },
        ],
        wording: proposal.content,
      }
    }),
    ...updates.map((update) => ({
      id: update.id,
      heading: "Suggested update",
      body: [
        "Agents kept running into this:",
        update.issue,
        "",
        "Current wording:",
        update.current.content,
        "",
        "Suggested wording:",
        ...(update.title ? [update.title] : []),
        update.content,
      ],
      choices: [
        { const: "apply", title: "Use the suggested wording" },
        { const: "dismiss", title: "Keep the current wording" },
      ],
    })),
  ]
  const counts = { accepted: 0, rejected: 0, applied: 0, dismissed: 0, skipped: 0 }
  let reviewer = login
  // The list was read before the first form, so consent or evidence can change while a
  // person decides. Each form rechecks first so it never shows wording that is gone.
  async function stillCurrent(id) {
    return !isCurrent || (await isCurrent(id))
  }
  for (const [index, item] of items.entries()) {
    if (!(await stillCurrent(item.id))) {
      counts.skipped++
      continue
    }
    const answer = await elicit({
      message: [
        `${item.heading} ${index + 1} of ${items.length} for ${repository}`,
        "",
        ...item.body,
      ].join("\n"),
      requestedSchema: {
        type: "object",
        properties: {
          decision: {
            type: "string",
            title: "Decision",
            oneOf: [...item.choices, { const: "skip", title: "Decide later" }],
            default: "skip",
          },
        },
        required: ["decision"],
      },
    })
    if (answer.action !== "accept") return { ...counts, stopped: true }
    const selected = item.choices.find((option) => option.const === answer.content?.decision)
    if (!selected) {
      counts.skipped++
      continue
    }
    const kind = selected.const
    if (!(await stillCurrent(item.id))) {
      counts.skipped++
      continue
    }
    const details = await elicit({
      message: [
        `Confirm: ${selected.title}`,
        "",
        ...item.body,
        "",
        "Submitting records your decision. Closing this form leaves it undecided.",
      ].join("\n"),
      requestedSchema: {
        type: "object",
        properties: {
          ...(kind === "accept"
            ? {
                content: {
                  type: "string",
                  title: "Wording",
                  description: "Edit to accept different wording.",
                  default: item.wording,
                },
              }
            : {
                reason: {
                  type: "string",
                  title: "Reason",
                  ...(kind === "reject" ? { minLength: 1, maxLength: 2000 } : {}),
                },
              }),
          login: {
            type: "string",
            title: "Your GitHub login",
            description: "Recorded as the person who decided.",
            ...(reviewer ? { default: reviewer } : {}),
          },
        },
        required:
          kind === "reject"
            ? ["reason", "login"]
            : kind === "accept"
              ? ["content", "login"]
              : ["login"],
      },
    })
    if (details.action !== "accept") return { ...counts, stopped: true }
    const choice = details.content ?? {}
    // A blank or mistyped login is not anyone's decision, so the item stays undecided.
    const confirmed = loginOf(choice.login)
    if (!confirmed) {
      counts.skipped++
      continue
    }
    reviewer = confirmed
    const suppliedContent = typeof choice.content === "string"
    const content = typeof choice.content === "string" ? choice.content.trim() : ""
    if (kind === "accept" && (!suppliedContent || !content)) {
      counts.skipped++
      continue
    }
    const reason = typeof choice.reason === "string" ? choice.reason.trim().slice(0, 2000) : ""
    if (kind === "reject" && !reason) {
      counts.skipped++
      continue
    }
    const recorded = await decide({
      kind,
      id: item.id,
      login: reviewer,
      ...(content && content !== item.wording ? { content } : {}),
      ...(kind !== "accept"
        ? {
            reason:
              reason ||
              `${DONE[kind][0].toUpperCase()}${DONE[kind].slice(1)} while reviewing in Copilot.`,
          }
        : {}),
    })
    if (recorded === false) counts.skipped++
    else counts[DONE[kind]]++
  }
  return { ...counts, stopped: false }
}

function loginOf(value) {
  const login = typeof value === "string" ? value.trim().replace(/^(?:github:|@)/, "") : ""
  return LOGIN.test(login) ? login : undefined
}

/**
 * The same operation ID every time a person applies an update here, so retrying an
 * apply that already finished keeps the first result instead of editing again.
 */
export function applyOperationId(proposalId) {
  const hex = createHash("sha256").update(`replica-learning mcp apply ${proposalId}`).digest("hex")
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-")
}
