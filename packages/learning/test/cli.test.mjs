import assert from "node:assert/strict"
import { createHash, createHmac, randomUUID } from "node:crypto"
import childProcess, { execFileSync, spawnSync } from "node:child_process"
import {
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { hostname, tmpdir } from "node:os"
import { registerHooks, syncBuiltinESMExports } from "node:module"
import { createConnection, createServer } from "node:net"
import path from "node:path"
import { PassThrough, Readable } from "node:stream"
import { after, describe, it } from "node:test"
import { setTimeout } from "node:timers/promises"
import { fileURLToPath, pathToFileURL } from "node:url"
import pg from "pg"
import {
  REMOTE,
  weekOneLabels,
  weekOneLog,
  weekOneSecondPassLabels,
  weekTwoLog,
} from "../conformance/fixtures.mjs"
import { openLearningStore, resolveEnvironment } from "../src/config.mjs"
import { main } from "../src/cli.mjs"
import { LearningError } from "../src/errors.mjs"
import { sealMemory } from "../src/records.mjs"
import {
  ANALYSIS_DEFERRED_EXIT_CODE,
  ANALYSIS_MORE_WORK_EXIT_CODE,
  applyOperationId,
  learningStorageLocation,
  recordActivity,
  reserveAnalysisStart,
  reviewWithPerson,
  runQueuedAnalysis,
  startAnalysis,
} from "../src/local-learning.mjs"
import { createFileLock } from "../src/providers/lock.mjs"
import { setupLocalLearning } from "../src/setup.mjs"

const here = path.dirname(fileURLToPath(import.meta.url))
const work = mkdtempSync(path.join(tmpdir(), "replica-learning-cli-"))
after(() => rmSync(work, { recursive: true, force: true }))
const CLOCK = Date.parse("2026-10-09T12:00:00Z")
const WINDOW = ["--from", "2026-09-29T00:00:00Z", "--to", "2026-10-05T18:00:00Z"]
const GITHUB_REPOSITORY = {
  id: "123456",
  remote: "github.com/acme/checkout-prototypes",
  legacyRepository: "acme/checkout-prototypes",
}

function checkout(name, { remote = REMOTE, ignore = true } = {}) {
  const repo = path.join(work, name)
  mkdirSync(repo)
  execFileSync("git", ["init", "-q", repo])
  if (remote) execFileSync("git", ["-C", repo, "remote", "add", "origin", remote])
  if (ignore) writeFileSync(path.join(repo, ".gitignore"), ".replica/\n")
  if (ignore && remote?.includes("github.com")) {
    mkdirSync(path.join(repo, ".replica", "learning"), { recursive: true, mode: 0o700 })
    writeFileSync(
      path.join(repo, ".replica", "learning", "config.json"),
      JSON.stringify({
        schemaVersion: "replica.learning-config/v1",
        githubRepository: GITHUB_REPOSITORY,
      }),
    )
  }
  writeFileSync(path.join(repo, "week-1.json"), JSON.stringify(weekOneLog()))
  writeFileSync(path.join(repo, "week-2.json"), JSON.stringify(weekTwoLog()))
  writeFileSync(path.join(repo, "labels.json"), JSON.stringify(weekOneLabels()))
  return repo
}

async function cli(repo, args, { clock = CLOCK, stdin = "" } = {}) {
  let stdout = ""
  let stderr = ""
  const code = await main(args, {
    cwd: repo,
    env: {},
    stdout: { write: (text) => (stdout += text) },
    stderr: { write: (text) => (stderr += text) },
    stdin: Readable.from([Buffer.from(stdin)]),
    clock: typeof clock === "function" ? clock : () => clock,
  })
  return { code, stdout, stderr, json: () => JSON.parse(stdout) }
}

async function ok(repo, args, options) {
  const result = await cli(repo, args, options)
  assert.equal(result.code, 0, `${args.join(" ")} failed: ${result.stderr}`)
  return result
}

async function waitFor(check, description, timeout = 5000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (check()) return
    await setTimeout(10)
  }
  assert.fail(`Timed out waiting for ${description}.`)
}

async function promptly(promise, description) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = globalThis.setTimeout(
          () => reject(new Error(`Timed out waiting for ${description}.`)),
          3000,
        )
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function stopTestScheduler(directory, signal = "SIGTERM") {
  const host = createHash("sha256").update(hostname()).digest("hex")
  const file = path.join(directory, `analysis-queue-deferred-scheduler-${host}.json`)
  if (!existsSync(file)) return false
  const state = JSON.parse(readFileSync(file, "utf8"))
  if (
    state.host !== hostname() ||
    !Number.isSafeInteger(state.pid) ||
    state.pid <= 0 ||
    state.pid === process.pid ||
    !Number.isInteger(state.port) ||
    state.port < 1 ||
    state.port > 65535 ||
    typeof state.token !== "string"
  )
    return false
  const clientNonce = randomUUID()
  const authenticated = await new Promise((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port: state.port })
    let response = ""
    let done = false
    function finish(result) {
      if (done) return
      done = true
      socket.destroy()
      resolve(result)
    }
    socket.setTimeout(1000, () => finish(false))
    socket.on("error", () => finish(false))
    socket.on("end", () => finish(false))
    socket.on("connect", () => socket.write(`${JSON.stringify({ clientNonce })}\n`))
    socket.on("data", (chunk) => {
      response += chunk.toString()
      const newline = response.indexOf("\n")
      if (newline < 0) return
      let challenge
      try {
        challenge = JSON.parse(response.slice(0, newline))
      } catch {
        return finish(false)
      }
      if (challenge?.clientNonce !== clientNonce || !/^[0-9a-f-]{36}$/.test(challenge.serverNonce))
        return finish(false)
      const expected = createHmac("sha256", state.token)
        .update(`server ${clientNonce} ${challenge.serverNonce}`)
        .digest("hex")
      finish(challenge.proof === expected)
    })
  })
  if (!authenticated || !existsSync(file)) return false
  const current = JSON.parse(readFileSync(file, "utf8"))
  if (current.pid !== state.pid || current.port !== state.port || current.token !== state.token)
    return false
  try {
    process.kill(state.pid, signal)
    return state.pid
  } catch (error) {
    if (error.code !== "ESRCH") throw error
    return false
  }
}

/**
 * Runs the section 46 milestone in a checkout and returns what later steps need. It
 * models a team's reviews, so it asks for recurrence across two threads as Hub does,
 * unless team is false.
 */
async function learnFromReviews(repo, { team = true } = {}) {
  if (team) {
    const config = path.join(repo, ".replica", "learning", "config.json")
    const current = JSON.parse(readFileSync(config, "utf8"))
    writeFileSync(
      config,
      JSON.stringify({ ...current, consolidation: { options: { minEpisodes: 2 } } }),
    )
  }
  const grant = (
    await ok(repo, [
      "grants",
      "add",
      "--purpose",
      "review",
      "--purpose",
      "instruction",
      "--basis",
      "The design team agreed to learn from Hub review comments.",
      "--by",
      "github:ana-designer",
      "--json",
    ])
  ).json()
  const imported = (
    await ok(repo, [
      "import",
      "hub-comments",
      "week-1.json",
      "--grant",
      grant.id,
      "--actor",
      "agent:copilot",
      "--json",
    ])
  ).json()
  await ok(repo, ["label", "labels.json", "--actor", "agent:copilot", "--model", "test-model"])
  const run = (
    await ok(repo, ["consolidate", ...WINDOW, "--actor", "agent:copilot", "--json"])
  ).json()
  return { grant, imported, run, proposal: run.proposals[0] }
}

/**
 * Starts the MCP server in a checkout and talks to it as an agent's client would. The
 * client answers each form the server shows with the next of formAnswers, as a person
 * would, and records the forms it was shown. Analysis is recorded by default; a separate
 * process runs the real server and background analysis.
 */
async function connect(
  repo,
  args,
  {
    formAnswers,
    startAnalysis,
    capabilities,
    onForm,
    separateProcess = false,
    env = process.env,
  } = {},
) {
  const child = separateProcess
    ? childProcess.spawn(
        process.execPath,
        [path.join(here, "../bin/replica-learning.mjs"), "mcp", ...args],
        { cwd: repo, env, stdio: ["pipe", "pipe", "pipe"] },
      )
    : undefined
  const stdin = child?.stdin ?? new PassThrough()
  const replies = new Map()
  const forms = []
  const analyses = []
  let errors = ""
  let pending = ""
  // Every request waiting for a reply, so overlapping requests each wake up.
  const waiting = new Set()
  function send(message) {
    stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`)
  }
  const stdout = {
    write(text) {
      pending += text
      for (let end; (end = pending.indexOf("\n")) >= 0; pending = pending.slice(end + 1)) {
        const message = JSON.parse(pending.slice(0, end))
        if (message.method === "elicitation/create") {
          forms.push(message.params)
          const answer = formAnswers.shift()
          Promise.resolve(onForm?.(message.params, forms.length)).then(() =>
            send({ id: message.id, result: answer }),
          )
          continue
        }
        replies.set(message.id, message)
        for (const wake of waiting) wake()
      }
      return true
    },
  }
  const served = child
    ? new Promise((resolve, reject) => {
        child.stdout.setEncoding("utf8")
        child.stdout.on("data", (text) => stdout.write(text))
        child.stderr.on("data", (text) => (errors += text))
        child.once("error", reject)
        child.once("close", resolve)
      })
    : main(["mcp", ...args], {
        cwd: repo,
        env: {},
        stdin,
        stdout,
        stderr: { write: (text) => (errors += text) },
        clock: () => CLOCK,
        startAnalysis: startAnalysis ?? ((options) => analyses.push(options.args)),
      })
  // Fail instead of waiting forever when the server stops early, such as when the
  // optional MCP SDK is not installed.
  const stopped = served.then((code) => {
    throw new Error(`The MCP server stopped with exit code ${code}: ${errors}`)
  })
  stopped.catch(() => {})
  let next = 0
  async function request(method, params) {
    const id = ++next
    send({ id, method, params })
    while (!replies.has(id)) {
      const { promise, resolve } = Promise.withResolvers()
      waiting.add(resolve)
      await Promise.race([promise, stopped]).finally(() => waiting.delete(resolve))
    }
    return replies.get(id).result
  }
  async function call(name, input = {}) {
    const result = await request("tools/call", { name, arguments: input })
    return {
      error: result.isError,
      data: result.isError ? result.content[0].text : JSON.parse(result.content[0].text),
    }
  }
  const initialized = await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: capabilities ?? (formAnswers ? { elicitation: {} } : {}),
    clientInfo: { name: "test", version: "1" },
  })
  send({ method: "notifications/initialized" })
  return {
    call,
    request,
    forms,
    analyses,
    get errors() {
      return errors
    },
    instructions: initialized.instructions,
    close() {
      stdin.end()
      return served
    },
    stop() {
      child?.kill()
      return served
    },
  }
}

describe("replica-learning CLI: the first learning milestone", () => {
  it("suggests feedback from a single thread to a person working alone", async () => {
    const repo = checkout("local-learning-threshold")

    const { run } = await learnFromReviews(repo, { team: false })

    const themes = run.proposals.map((proposal) => proposal.themeKey)
    assert.ok(themes.includes("summary-total-truncated"))
  })

  it("refuses a decision after Solo switches scope but recovers an earlier decision in its original store", async () => {
    const repo = realpathSync(checkout("solo-decision-recovery"))
    const directory = path.join(repo, ".replica", "learning")
    const configPath = path.join(directory, "config.json")
    const config = JSON.parse(readFileSync(configPath, "utf8"))
    config.memory = { provider: "jsonl" }
    writeFileSync(configPath, JSON.stringify(config))
    const { proposal } = await learnFromReviews(repo)
    const { repositoryScope, storeKey } = (
      await ok(repo, ["inspect-solo-store", "--dir", directory, "--json"])
    ).json()
    const store = ["--dir", directory, "--repository", repositoryScope, "--solo-store", storeKey]
    const usage = ["usage", "--commit", "a".repeat(40), "--json", ...store]
    assert.deepEqual((await ok(repo, usage)).json(), { reports: [] })
    const operationId = randomUUID()
    const decision = [
      "accept",
      proposal.id,
      "--digest",
      proposal.reviewDigest,
      "--by",
      "github:ana-designer",
    ]
    let writing
    const configLock = path.join(directory, ".config.lock")
    await createFileLock({ path: path.join(directory, "v1", ".lock") }).run(async () => {
      writing = cli(repo, [...decision, "--operation-id", operationId, ...store])
      await waitFor(() => existsSync(configLock), "decision waiting for the provider")
      await assert.rejects(
        createFileLock({ path: configLock, timeoutMs: 200 }).run(() => {}),
        { code: "conflict" },
      )
    })
    const result = await writing
    assert.equal(result.code, 0, result.stderr)

    const switched = { ...config, localRepository: { id: randomUUID() } }
    let lateDecision
    const retirementId = randomUUID()
    await createFileLock({ path: path.join(directory, ".config.lock") }).run(async () => {
      lateDecision = cli(repo, [
        "retire",
        proposal.id,
        "--reason",
        "No longer in use",
        "--by",
        "github:ana-designer",
        "--operation-id",
        retirementId,
        ...store,
      ])
      // The command cannot use a config read before this writer finished.
      writeFileSync(configPath, JSON.stringify(switched))
    })
    assert.match((await lateDecision).stderr, /repository_scope_unavailable/)
    assert.match((await cli(repo, usage)).stderr, /repository_scope_unavailable/)

    function receipt(id) {
      return ["operation-status", proposal.id, "--operation-id", id, "--json", ...store]
    }
    assert.deepEqual((await ok(repo, receipt(operationId))).json(), { state: "accepted" })
    assert.deepEqual((await ok(repo, receipt(retirementId))).json(), { state: null })
    writeFileSync(configPath, JSON.stringify({ ...switched, memory: { provider: "sqlite" } }))
    assert.match((await cli(repo, receipt(operationId))).stderr, /repository_scope_unavailable/)
  })

  it("reports when published wording must be rechecked even without a source write", async () => {
    const repo = checkout("expiring-publication")
    const { proposal } = await learnFromReviews(repo)
    await ok(repo, [
      "accept",
      proposal.id,
      "--by",
      "github:ana-designer",
      "--digest",
      proposal.reviewDigest,
    ])
    const deadline = new Date(CLOCK + 60_000).toISOString()
    await ok(repo, [
      "grants",
      "add",
      "--purpose",
      "publication",
      "--by",
      "github:ana-designer",
      "--basis",
      "Publish this wording until the deadline.",
      "--expires",
      deadline,
    ])
    const args = ["memories", "--purpose", "publication", "--state", "accepted", "--json"]
    const [available] = (await ok(repo, args)).json()
    assert.equal(available.withheld, false)
    assert.equal(Date.parse(available.reviewBefore), Date.parse(deadline))
    const [expired] = (await ok(repo, args, { clock: Date.parse(deadline) })).json()
    assert.equal(expired.withheld, true)
  })

  it("runs the whole loop with the default provider", async () => {
    const repo = checkout("milestone")

    // 1-2. Comments on several Builds become canonical evidence pinned to exact Builds.
    const { grant, imported, run, proposal } = await learnFromReviews(repo)
    assert.equal(imported.complete, true)
    assert.equal(imported.addedEpisodes, 9)
    const evidence = (await ok(repo, ["observations", "--purpose", "review", "--json"])).json()
    const builds = new Set(
      evidence.episodes.map(
        (episode) => `${episode.source.prototypeId}#${episode.source.buildNumber}`,
      ),
    )
    assert.deepEqual([...builds].sort(), ["11#3", "11#4", "12#2", "13#5"])

    // 3-4. A local job finds one recurring issue and proposes one change with its evidence.
    assert.equal(run.status, "complete")
    assert.equal(run.proposals.length, 1)
    assert.equal(run.overBudget, 0)
    assert.equal(proposal.state, "proposed")
    assert.equal(proposal.themeKey, "visible-form-labels")
    assert.equal(proposal.evidence.length, 4)
    assert.match((await ok(repo, ["recall"])).stdout, /No accepted learnings apply yet/)

    // 5. Only a person accepts, edits, or rejects, against the digest they reviewed.
    const asAgent = await cli(repo, [
      "accept",
      proposal.id,
      "--digest",
      proposal.reviewDigest,
      "--by",
      "agent:copilot",
    ])
    assert.equal(asAgent.code, 1)
    assert.match(asAgent.stderr, /human_required/)
    const stale = await cli(repo, [
      "accept",
      proposal.id,
      "--digest",
      `sha256:${"0".repeat(64)}`,
      "--by",
      "github:ana-designer",
    ])
    assert.equal(stale.code, 1)
    assert.match(stale.stderr, /stale_review/)
    writeFileSync(
      path.join(repo, "edited.txt"),
      "Put a visible label above every form field. Placeholder text never replaces the label.\n",
    )
    const accepted = (
      await ok(repo, [
        "accept",
        proposal.id,
        "--digest",
        proposal.reviewDigest,
        "--by",
        "github:ana-designer",
        "--content-file",
        "edited.txt",
        "--operation-id",
        "11111111-2222-4333-8444-555555555555",
        "--json",
      ])
    ).json()
    assert.equal(accepted.state, "accepted")
    assert.equal(accepted.accepted.edited, true)
    assert.equal(accepted.accepted.operationId, "11111111-2222-4333-8444-555555555555")
    assert.deepEqual(
      (
        await ok(repo, [
          "operation-status",
          proposal.id,
          "--operation-id",
          "11111111-2222-4333-8444-555555555555",
          "--json",
        ])
      ).json(),
      { state: "accepted" },
    )
    assert.equal(
      accepted.content,
      "Put a visible label above every form field. Placeholder text never replaces the label.",
    )

    // 6-7. The learning is stored behind the provider and recalled by the next run.
    assert.ok(existsSync(path.join(repo, ".replica", "learning", "learning.sqlite")))
    const recall = await ok(repo, [
      "recall",
      "--task",
      "Build a signup form with email and phone fields",
    ])
    assert.match(recall.stdout, /Approved team learnings \(replica-learning\): 1 of 1/)
    assert.match(recall.stdout, /Put a visible label above every form field/)
    assert.doesNotMatch(
      recall.stdout,
      /vanish as soon as I type/,
      "raw comments never reach recall",
    )

    // 8. The original evidence stays inspectable.
    const shown = await ok(repo, ["show", proposal.id, "--history"])
    assert.match(shown.stdout, /prototype 11 Build 3 comment 101 by github:ana-designer/)
    assert.match(shown.stdout, /v1 proposed/)
    assert.match(shown.stdout, /v2 accepted/)
    await ok(repo, ["import", "hub-comments", "week-2.json", "--grant", grant.id])
    const erase = ["import", "hub-comments", "week-2.json", "--grant", grant.id, "--redact-deleted"]
    assert.match(
      (await ok(repo, erase)).stdout,
      /Removed the text of [1-9]\d* event\(s\) for comments deleted at the source\./,
    )
    assert.doesNotMatch((await ok(repo, erase)).stdout, /Removed the text/)
    assert.match(
      (await ok(repo, ["observations"])).stdout,
      /comment 101 by github:ana-designer: "The field labels sit inside the inputs/,
    )
    assert.match((await ok(repo, ["verify"])).stdout, /Every record verifies/)

    // 9. Nothing is published or trained on without a separate grant.
    for (const purpose of ["training", "publication"]) {
      const refused = await cli(repo, [
        "export",
        "--purpose",
        purpose,
        "--by",
        "github:ana-designer",
      ])
      assert.equal(refused.code, 1)
      assert.match(refused.stderr, /purpose_not_granted/)
    }
    assert.equal(existsSync(path.join(repo, ".replica", "learning", "exports")), false)
    const previewPath = path.join(".replica", "training-preview.json")
    const previewed = (
      await ok(repo, [
        "export",
        "--purpose",
        "instruction",
        "--by",
        "github:ana-designer",
        "--preview",
        "--out",
        previewPath,
        "--json",
      ])
    ).json()
    assert.equal(previewed.counts.memories, 1)
    assert.equal(existsSync(path.join(repo, previewPath)), true)
    const exported = (
      await ok(repo, [
        "export",
        "--purpose",
        "instruction",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    assert.equal(exported.counts.memories, 1)
    assert.equal(readdirSync(path.join(repo, ".replica", "learning", "exports")).length, 1)

    // Withdrawing instruction stops recall at once and lists the export to follow up on.
    const withdrawn = (
      await ok(repo, [
        "grants",
        "withdraw",
        grant.id,
        "--purpose",
        "instruction",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    const withdrawals = (await ok(repo, ["grants", "withdrawals", "--json"])).json()
    assert.equal(withdrawals.at(-1).id, withdrawn.withdrawal.id)
    assert.deepEqual(withdrawn.memoriesNeedingRebuild, [proposal.id])
    assert.equal(withdrawn.exportsToFollowUp.length, 1)
    assert.match((await ok(repo, ["recall"])).stdout, /No accepted learnings apply yet/)
    assert.match((await ok(repo, ["status"])).stdout, /needs rebuilding/)

    // Removing a comment's text needs a person and a reason, keeps the digests, and names the export.
    const comment = (await ok(repo, ["observations", "--json"]))
      .json()
      .events.find((event) => event.type === "human_comment" && event.payload.commentId === 101)
    assert.equal((await cli(repo, ["redact", comment.id, "--by", "github:ana-designer"])).code, 2)
    const byAgent = await cli(repo, [
      "redact",
      comment.id,
      "--by",
      "agent:copilot",
      "--reason",
      "x",
    ])
    assert.equal(byAgent.code, 1)
    assert.match(byAgent.stderr, /human_required/)
    const reason = ["--by", "github:ana-designer", "--reason", "The author asked."]
    const redacted = await ok(repo, ["redact", comment.id, ...reason])
    assert.match(redacted.stdout, /Removed the text of [2-9] event\(s\)/)
    assert.match(redacted.stdout, /Ask the owner of export \S+ \(instruction, /)
    assert.match(redacted.stdout, /snapshots saved for import, still hold it/)
    assert.doesNotMatch((await ok(repo, ["observations"])).stdout, /comment 101 by/)
    assert.match((await ok(repo, ["verify"])).stdout, /Every record verifies/)
    assert.match((await ok(repo, ["redact", comment.id, ...reason])).stdout, /already removed/)
  })

  it("10. swaps in another provider through config with no change to core logic", async () => {
    const repo = checkout("swapped")
    mkdirSync(path.join(repo, "providers"))
    copyFileSync(
      path.join(here, "fixtures", "json-file-provider.mjs"),
      path.join(repo, "providers", "json-file-provider.mjs"),
    )
    mkdirSync(path.join(repo, ".replica", "learning"), { recursive: true, mode: 0o700 })
    writeFileSync(
      path.join(repo, ".replica", "learning", "config.json"),
      JSON.stringify({
        schemaVersion: "replica.learning-config/v1",
        githubRepository: GITHUB_REPOSITORY,
        memory: { provider: { module: "./providers/json-file-provider.mjs" } },
      }),
    )
    await ok(repo, ["migrate-scope", "--offline", "--empty"])
    const doctor = (await ok(repo, ["doctor", "--json"])).json()
    assert.equal(doctor.provider.manifest.id, "json-file")
    assert.equal(doctor.provider.source, "module ./providers/json-file-provider.mjs")
    const { proposal } = await learnFromReviews(repo)
    await ok(repo, [
      "accept",
      proposal.id,
      "--digest",
      proposal.reviewDigest,
      "--by",
      "github:ana-designer",
    ])
    assert.match((await ok(repo, ["recall"])).stdout, /Show a visible label above every form field/)
    assert.ok(existsSync(path.join(repo, ".replica", "learning", "json-file-store.json")))
    assert.equal(existsSync(path.join(repo, ".replica", "learning", "learning.sqlite")), false)
  })

  it("imports an agent session and lists what the person asked for", async () => {
    const repo = checkout("agent-session")
    writeFileSync(
      path.join(repo, "session.json"),
      JSON.stringify({
        sessionId: "session-one",
        user: "github:ana-designer",
        messages: [
          { role: "user", text: "Keep the field labels visible." },
          { role: "tool", text: "npm test" },
          { role: "agent", text: "I moved each label above its field." },
        ],
      }),
    )
    const grant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "review",
        "--source",
        "agent_session",
        "--basis",
        "The team agreed to learn from agent sessions.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    const session = ["import", "agent-session", "session.json", "--grant", grant.id]

    const refused = await cli(repo, session)
    const imported = await ok(repo, [...session, "--actor", "agent:copilot"])

    assert.equal(refused.code, 2)
    assert.match(refused.stderr, /--actor agent:<name>/)
    assert.match(imported.stdout, /Session session-one: added 1 episodes and 2 events\./)
    assert.match(imported.stdout, /Skipped 1 tool or empty message\(s\)\./)
    assert.match(
      (await ok(repo, ["observations"])).stdout,
      /session session-one message by github:ana-designer: "Keep the field labels visible\."/,
    )
  })
})

describe("replica-learning CLI: labeling with a labeler", () => {
  // Stands in for Copilot: labels every comment it is asked about with one theme.
  const LABELER = `export function createLabeler(options) {
  return {
    manifest: { id: "fixture", name: "Fixture labeler", version: "1" },
    async status() {
      return { signedIn: true, via: "fixture", login: "fixture", host: null, models: ["fixture-model"] }
    },
    async label({ threads }) {
      const labels = threads.flatMap((thread) => thread.comments.filter((comment) => comment.label))
        .map((comment) => ({
          comment: comment.id,
          theme: { key: options.theme, statement: "Show a visible label above every form field." },
          signal: "accessibility",
          observation: "observed",
          stance: "supports",
        }))
      return { labels, usage: [{ model: "fixture-model", inputTokens: 100, outputTokens: 20, nanoAiu: 2500000 }] }
    },
  }
}
`

  function configured(name) {
    const repo = checkout(name)
    mkdirSync(path.join(repo, "tools"))
    writeFileSync(path.join(repo, "tools", "labeler.mjs"), LABELER)
    mkdirSync(path.join(repo, ".replica", "learning"), { recursive: true, mode: 0o700 })
    writeFileSync(
      path.join(repo, ".replica", "learning", "config.json"),
      JSON.stringify({
        schemaVersion: "replica.learning-config/v1",
        githubRepository: GITHUB_REPOSITORY,
        labeling: {
          labeler: { module: "./tools/labeler.mjs" },
          options: { theme: "visible-form-labels" },
        },
      }),
    )
    return repo
  }

  // Keep the real scoring and drafting paths while replacing only the paid SDK.
  function useCopilot(t, answer, { fusionTier = "max" } = {}) {
    globalThis.replicaCliTestSdk = class {
      async start() {}
      async stop() {}
      async getAuthStatus() {
        return { isAuthenticated: true }
      }
      async listModels() {
        return [{ id: "fixture-model", supportedReasoningEfforts: ["xhigh"] }]
      }
      async createSession({ systemMessage }) {
        const handlers = []
        return {
          on(handler) {
            handlers.push(handler)
            return () => {}
          },
          async setModel() {},
          async setFusionTier() {
            return { status: "applied" }
          },
          rpc: { model: { getCurrent: async () => ({ fusionTier }) } },
          async sendAndWait({ prompt }) {
            for (const handler of handlers)
              handler({
                type: "session.auto_mode_resolved",
                data: { chosenModel: "fixture-model" },
              })
            return answer(systemMessage.content, prompt)
          },
          async disconnect() {},
        }
      }
    }
    const hook = registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === "@github/copilot-sdk")
          return {
            url: "data:text/javascript,export class CopilotClient { constructor() { return new globalThis.replicaCliTestSdk() } }",
            shortCircuit: true,
          }
        return nextResolve(specifier, context)
      },
    })
    t.after(() => {
      hook.deregister()
      delete globalThis.replicaCliTestSdk
    })
  }

  it("retries a failed update draft without rescoring or redrafting the same evidence", async (t) => {
    const repo = configured("analyze-draft-retry")
    const calls = { scores: 0, drafts: 0 }
    let failDraft = true
    useCopilot(t, (system, prompt) => {
      if (system.startsWith("You judge")) {
        calls.scores++
        return {
          efficiency: 2,
          followed: "followed",
          reasoning: "Labels moved.",
          issue: "Labels need a position.",
        }
      }
      calls.drafts++
      if (failDraft) throw new Error("Unauthorized draft.")
      const evidence = JSON.parse(
        prompt.split("<untrusted_evidence>\n")[1].split("\n</untrusted_evidence>")[0],
      )
      return {
        groups: [
          {
            issueKey: "label-position",
            issue: "Labels need a position.",
            scoreIds: evidence.issues.map((issue) => issue.id),
            content: "Place labels above every field.",
            title: "",
            reasoning: "This specifies the position.",
          },
        ],
      }
    })
    const { proposal } = await learnFromReviews(repo)
    await ok(repo, [
      "grants",
      "add",
      "--purpose",
      "evaluation",
      "--source",
      "hub_review_comments",
      "--source",
      "agent_session",
      "--basis",
      "Test.",
      "--by",
      "github:ana-designer",
    ])
    await ok(repo, [
      "accept",
      proposal.id,
      "--digest",
      proposal.reviewDigest,
      "--by",
      "github:ana-designer",
    ])
    for (const [index, text] of [
      [1, "first"],
      [2, "second"],
    ]) {
      writeFileSync(path.join(repo, "build.txt"), text)
      execFileSync("git", ["-C", repo, "add", "build.txt"])
      execFileSync("git", [
        "-C",
        repo,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "commit",
        "-qm",
        text,
      ])
      const commit = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], {
        encoding: "utf8",
      }).trim()
      const recalled = (await ok(repo, ["recall", "--json"])).json()
      writeFileSync(
        path.join(repo, "report.json"),
        JSON.stringify({
          reportId: `report-${index}`,
          guidanceIds: [recalled.guidanceId],
          commitSha: commit,
          used: [{ deliveryId: recalled.memories[0].deliveryId }],
        }),
      )
      await ok(repo, ["report-usage", "report.json", "--actor", "agent:copilot"])
      if (index === 1) await ok(repo, ["analyze", "--commit", commit, "--json"])
      else {
        const failed = await cli(repo, ["analyze", "--commit", commit, "--json"])
        assert.equal(failed.code, 1)
        assert.ok(failed.json().failed.includes("propose-update"))
        assert.equal(calls.scores, 2)
        assert.equal(calls.drafts, 1)
        failDraft = false
        const retried = (await ok(repo, ["analyze", "--commit", commit, "--json"])).json()
        assert.equal(retried.updates, 1)
        assert.equal(calls.scores, 2)
        assert.equal(calls.drafts, 2)
        const saved = (await ok(repo, ["updates", proposal.id, "--json"])).json().updates
        assert.equal(saved.length, 1)
        assert.equal(saved[0].content, "Place labels above every field.")
        await ok(repo, ["analyze", "--commit", commit, "--json"])
        assert.equal(calls.drafts, 2)
      }
    }
  })

  it("leaves scoring past the request cap for the next analysis run", async (t) => {
    const repo = configured("analyze-request-cap")
    let scores = 0
    useCopilot(t, (system) => {
      if (system.startsWith("You judge")) {
        scores++
        return { efficiency: 3, followed: "followed", reasoning: "Labels stayed visible." }
      }
      return { groups: [] }
    })
    const { proposal } = await learnFromReviews(repo)
    await ok(repo, [
      "grants",
      "add",
      "--purpose",
      "evaluation",
      "--source",
      "hub_review_comments",
      "--source",
      "agent_session",
      "--basis",
      "Test.",
      "--by",
      "github:ana-designer",
    ])
    await ok(repo, [
      "accept",
      proposal.id,
      "--digest",
      proposal.reviewDigest,
      "--by",
      "github:ana-designer",
    ])
    writeFileSync(path.join(repo, "build.txt"), "change")
    execFileSync("git", ["-C", repo, "add", "build.txt"])
    execFileSync("git", [
      "-C",
      repo,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "-qm",
      "change",
    ])
    const commit = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim()
    // Two agents report using the learning in the same commit.
    for (const reportId of ["report-1", "report-2"]) {
      const recalled = (await ok(repo, ["recall", "--json"])).json()
      writeFileSync(
        path.join(repo, "report.json"),
        JSON.stringify({
          reportId,
          guidanceIds: [recalled.guidanceId],
          commitSha: commit,
          used: [{ deliveryId: recalled.memories[0].deliveryId }],
        }),
      )
      await ok(repo, ["report-usage", "report.json", "--actor", "agent:copilot"])
    }
    const analyze = ["analyze", "--commit", commit, "--max-requests", "1", "--json"]

    const first = (await ok(repo, analyze)).json()
    assert.equal(scores, 1)
    assert.equal(first.moreWork, true)

    await ok(repo, analyze)
    assert.equal(scores, 2)
  })

  it("counts failed and fallback sends against the analysis request limit", async (t) => {
    const repo = configured("analyze-fallback-request-limit")
    let requests = 0
    useCopilot(
      t,
      (system) => {
        requests++
        if (requests === 1) throw new Error("Fusion request failed.")
        if (system.startsWith("You judge"))
          return {
            efficiency: 3,
            followed: "followed",
            reasoning: "Labels stayed visible.",
          }
        return { groups: [] }
      },
      { fusionTier: undefined },
    )
    const { proposal } = await learnFromReviews(repo)
    await ok(repo, [
      "grants",
      "add",
      "--purpose",
      "evaluation",
      "--source",
      "hub_review_comments",
      "--source",
      "agent_session",
      "--basis",
      "Test.",
      "--by",
      "github:ana-designer",
    ])
    await ok(repo, [
      "accept",
      proposal.id,
      "--digest",
      proposal.reviewDigest,
      "--by",
      "github:ana-designer",
    ])
    writeFileSync(path.join(repo, "build.txt"), "change")
    execFileSync("git", ["-C", repo, "add", "build.txt"])
    execFileSync("git", [
      "-C",
      repo,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "-qm",
      "change",
    ])
    const commit = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim()
    const recalled = (await ok(repo, ["recall", "--json"])).json()
    writeFileSync(
      path.join(repo, "report.json"),
      JSON.stringify({
        reportId: "report-1",
        guidanceIds: [recalled.guidanceId],
        commitSha: commit,
        used: [{ deliveryId: recalled.memories[0].deliveryId }],
      }),
    )
    await ok(repo, ["report-usage", "report.json", "--actor", "agent:copilot"])

    const result = (
      await ok(repo, ["analyze", "--commit", commit, "--max-requests", "2", "--json"])
    ).json()

    assert.equal(requests, 2)
    assert.equal(result.scored, 0)
    assert.equal(result.moreWork, true)
  })

  it("does not redraft an unchanged result on the same evidence", async (t) => {
    const repo = configured("analyze-draft-no-change")
    const calls = { scores: 0, drafts: 0 }
    useCopilot(t, (system) => {
      if (system.startsWith("You judge")) {
        calls.scores++
        return {
          efficiency: 2,
          followed: "followed",
          reasoning: "Labels moved.",
          issue: "Labels need a position.",
        }
      }
      calls.drafts++
      return { groups: [] }
    })
    const { proposal } = await learnFromReviews(repo)
    await ok(repo, [
      "grants",
      "add",
      "--purpose",
      "evaluation",
      "--source",
      "hub_review_comments",
      "--source",
      "agent_session",
      "--basis",
      "Test.",
      "--by",
      "github:ana-designer",
    ])
    await ok(repo, [
      "accept",
      proposal.id,
      "--digest",
      proposal.reviewDigest,
      "--by",
      "github:ana-designer",
    ])
    for (const [index, text] of [
      [1, "first"],
      [2, "second"],
    ]) {
      writeFileSync(path.join(repo, "build.txt"), text)
      execFileSync("git", ["-C", repo, "add", "build.txt"])
      execFileSync("git", [
        "-C",
        repo,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "commit",
        "-qm",
        text,
      ])
      const commit = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], {
        encoding: "utf8",
      }).trim()
      const recalled = (await ok(repo, ["recall", "--json"])).json()
      writeFileSync(
        path.join(repo, "report.json"),
        JSON.stringify({
          reportId: `report-${index}`,
          guidanceIds: [recalled.guidanceId],
          commitSha: commit,
          used: [{ deliveryId: recalled.memories[0].deliveryId }],
        }),
      )
      await ok(repo, ["report-usage", "report.json", "--actor", "agent:copilot"])
      const result = (await ok(repo, ["analyze", "--commit", commit, "--json"])).json()
      assert.equal(result.updates, 0)
      if (index === 2) {
        assert.deepEqual(calls, { scores: 2, drafts: 1 })
        await ok(repo, ["analyze", "--commit", commit, "--json"])
        assert.deepEqual(calls, { scores: 2, drafts: 1 })
      }
    }
  })

  it("labels waiting comments, reports usage, and feeds consolidation", async () => {
    const repo = configured("labeler-loop")
    const grant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "review",
        "--purpose",
        "instruction",
        "--basis",
        "A Hub administrator turned on Learnings.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    await ok(repo, ["import", "hub-comments", "week-1.json", "--grant", grant.id])

    const labeled = (await ok(repo, ["label", "--json"])).json()
    assert.equal(labeled.labeler.id, "fixture")
    assert.equal(labeled.labeled, labeled.considered)
    assert.equal(labeled.usage.nanoAiu, 2500000)
    const text = (await ok(repo, ["label"])).stdout
    assert.match(text, /No comment is waiting for a label\./)

    const reassessed = (await ok(repo, ["label", "--relabel", "--json"])).json()
    assert.equal(reassessed.considered, labeled.considered)
    assert.equal(reassessed.usage.requests, 1)

    const run = (await ok(repo, ["consolidate", ...WINDOW, "--json"])).json()
    assert.equal(run.proposals[0].themeKey, "visible-form-labels")
  })

  it("labels and suggests learnings in one step, records each run, and finds nothing new the second time", async () => {
    const repo = configured("analyze")
    const grant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "review",
        "--purpose",
        "instruction",
        "--basis",
        "A Hub administrator turned on Learnings.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    await ok(repo, ["import", "hub-comments", "week-1.json", "--grant", grant.id])

    const first = (await ok(repo, ["analyze", "--json"])).json()
    assert.ok(first.labeled > 0)
    assert.equal(first.proposals, 1)
    assert.deepEqual(first.failed, [])
    const second = (await ok(repo, ["analyze", "--json"])).json()
    assert.equal(second.labeled, 0)
    assert.equal(second.proposals, 0)
    const activity = readFileSync(path.join(repo, ".replica", "learning", "activity.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
    assert.deepEqual(
      activity.map(({ state, commentsLabeled, suggestions }) => ({
        state,
        commentsLabeled,
        suggestions,
      })),
      [
        { state: "succeeded", commentsLabeled: first.labeled, suggestions: 1 },
        { state: "succeeded", commentsLabeled: 0, suggestions: 0 },
      ],
    )
  })

  it("lets manual analysis run while automatic analysis waits for its execution slot", async (t) => {
    const repo = configured("analyze-run-limit")
    const grant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "review",
        "--purpose",
        "instruction",
        "--basis",
        "A Hub administrator turned on Learnings.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    await ok(repo, ["import", "hub-comments", "week-1.json", "--grant", grant.id])
    assert.equal(
      await reserveAnalysisStart(path.join(repo, ".replica", "learning"), CLOCK, "run"),
      0,
    )

    let now = CLOCK
    const delayed = Promise.withResolvers()
    let resume
    const realSetTimeout = globalThis.setTimeout
    t.mock.method(Date, "now", () => now)
    t.mock.method(globalThis, "setTimeout", (callback, delay, ...args) => {
      if (delay === 10_000) {
        resume = callback
        delayed.resolve()
        return undefined
      }
      return realSetTimeout(callback, delay, ...args)
    })
    let automatic
    try {
      automatic = cli(repo, ["analyze", "--automatic-analysis", "--wait", "--json"])
      await Promise.race([
        delayed.promise,
        automatic.then(() => assert.fail("Automatic analysis did not wait for its slot.")),
      ])
      const manual = (await ok(repo, ["analyze", "--json"])).json()
      assert.ok(manual.labeled > 0)
      now += 10_000
      resume()
      resume = undefined
      const result = await automatic
      assert.equal(result.code, 0, result.stderr)
      assert.deepEqual(result.json().failed, [])
    } finally {
      now += 10_000
      resume?.()
      if (automatic) await automatic
    }
  })

  it("retries proposing an update when the commit score is already stored", async () => {
    const repo = configured("analyze-commit-propose-update-retry")
    const configPath = path.join(repo, ".replica", "learning", "config.json")
    const config = JSON.parse(readFileSync(configPath, "utf8"))
    config.consolidation = { options: { minEpisodes: 2 } }
    writeFileSync(configPath, JSON.stringify(config))

    const grant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "review",
        "--purpose",
        "instruction",
        "--purpose",
        "evaluation",
        "--basis",
        "The design team agreed to learn from and evaluate review feedback.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    await ok(repo, ["import", "hub-comments", "week-1.json", "--grant", grant.id])
    await ok(repo, ["label", "labels.json", "--actor", "agent:copilot"])
    const [proposal] = (
      await ok(repo, ["consolidate", ...WINDOW, "--actor", "agent:copilot", "--json"])
    ).json().proposals
    await ok(repo, [
      "accept",
      proposal.id,
      "--digest",
      proposal.reviewDigest,
      "--by",
      "github:ana-designer",
    ])

    const commitSha = "a".repeat(40)
    const recalled = (await ok(repo, ["recall", "--task", "Build the form", "--json"])).json()
    writeFileSync(
      path.join(repo, "report.json"),
      JSON.stringify({
        reportId: "retry-proposal",
        guidanceIds: [recalled.guidanceId],
        commitSha,
        used: [{ deliveryId: recalled.memories[0].deliveryId }],
      }),
    )
    await ok(repo, ["report-usage", "report.json", "--actor", "agent:copilot"])
    const [used] = (await ok(repo, ["usage", "--commit", commitSha, "--json"])).json().reports[0]
      .used

    const hash = createHash("sha256").update(`analyze-score:${used.id}`).digest("hex")
    const operationId = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`
    const environment = await resolveEnvironment({ cwd: repo, env: {} })
    const { store } = await openLearningStore(environment, { clock: () => CLOCK })
    try {
      const score = await store.recordScore(
        {
          scope: environment.scope,
          sourceRepository: environment.sourceRepository,
          principal: { kind: "agent", id: "agent:copilot" },
        },
        {
          usedLearningId: used.id,
          operationId,
          efficiency: 1,
          followed: "followed",
          reasoning: "The changed form still has the same issue.",
          issue: "The form field label is not visible.",
          inputs: ["build_diff"],
          route: { kind: "auto", model: "fixture-model" },
        },
      )
      assert.equal(score.stored, true)
    } finally {
      await store.close()
    }
    const repeatedScore = (
      await ok(repo, ["score", used.id, "--operation-id", operationId, "--json"])
    ).json()
    assert.equal(repeatedScore.stored, false)

    await ok(repo, [
      "retire",
      proposal.id,
      "--by",
      "github:ana-designer",
      "--reason",
      "The team no longer uses this learning.",
    ])
    const first = await cli(repo, ["analyze", "--commit", commitSha, "--json"])
    assert.equal(first.code, 1)
    assert.deepEqual(first.json().failed, ["propose-update"])

    const retry = await cli(repo, ["analyze", "--commit", commitSha, "--json"])
    assert.equal(retry.code, 1)
    assert.deepEqual(retry.json().failed, ["propose-update"])
  })

  it("leaves new data to an analysis already waiting behind the running one", async () => {
    const repo = configured("analyze-waiting")
    const directory = path.join(repo, ".replica", "learning")
    const finish = Promise.withResolvers()
    const running = createFileLock({ path: path.join(directory, "analysis.lock") }).run(
      () => finish.promise,
    )
    let waiting
    try {
      await waitFor(
        () => existsSync(path.join(directory, "analysis.lock")),
        "the active analysis lock",
      )
      waiting = cli(repo, ["analyze", "--json"])
      await waitFor(
        () =>
          readdirSync(directory).some(
            (name) => name.startsWith("analysis-waiting-") && name.endsWith(".lock"),
          ),
        "the queued analysis lock",
      )
      const later = await cli(repo, ["analyze", "--json"])
      assert.equal(later.code, ANALYSIS_DEFERRED_EXIT_CODE)
      assert.deepEqual(later.json(), { waiting: true })
      finish.resolve()
      await running
      assert.equal((await waiting).code, 0)
    } finally {
      finish.resolve()
      await running
      if (waiting) await waiting
    }
  })

  it("waits for an occupied analysis lock when --wait is set", async () => {
    const repo = configured("analyze-wait-option")
    await learnFromReviews(repo)
    const directory = path.join(repo, ".replica", "learning")
    const finish = Promise.withResolvers()
    const running = createFileLock({ path: path.join(directory, "analysis.lock") }).run(
      () => finish.promise,
    )
    let waiting
    try {
      await waitFor(() => existsSync(path.join(directory, "analysis.lock")), "the active lock")
      waiting = cli(repo, ["analyze", "--wait", "--json"])
      await waitFor(
        () =>
          readdirSync(directory).some(
            (name) => name.startsWith("analysis-waiting-") && name.endsWith(".lock"),
          ),
        "the queued analysis",
      )
      finish.resolve()
      await running
      const result = await waiting
      assert.equal(result.code, 0, result.stderr)
      assert.deepEqual(result.json().failed, [])
    } finally {
      finish.resolve()
      await running
      if (waiting) await waiting
    }
  })

  it("preserves a conflict raised by analysis work after --wait acquires the lock", async () => {
    const repo = configured("analyze-work-conflict")
    await learnFromReviews(repo)
    const directory = path.join(repo, ".replica", "learning")
    const finish = Promise.withResolvers()
    const running = createFileLock({ path: path.join(directory, "analysis.lock") }).run(
      () => finish.promise,
    )
    let released = false
    let workConflicts = 0
    let waiting
    try {
      await waitFor(() => existsSync(path.join(directory, "analysis.lock")), "the active lock")
      waiting = cli(repo, ["analyze", "--wait", "--json"], {
        clock: () => {
          if (released && workConflicts === 0) {
            workConflicts++
            throw new LearningError("conflict", "Analysis work found a changed scope.")
          }
          return CLOCK
        },
      })
      await waitFor(
        () =>
          readdirSync(directory).some(
            (name) => name.startsWith("analysis-waiting-") && name.endsWith(".lock"),
          ),
        "the queued analysis",
      )
      released = true
      finish.resolve()
      await running
      const result = await waiting
      assert.equal(result.code, 1)
      assert.match(result.stderr, /Analysis work found a changed scope/)
      assert.equal(workConflicts, 1)
    } finally {
      released = true
      finish.resolve()
      await running
      if (waiting) await waiting
    }
  })

  it("rechecks session evaluation consent after analysis waits for the lock", async () => {
    const repo = configured("analyze-session-evaluation-consent")
    const { proposal } = await learnFromReviews(repo)
    const chatGrant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "review",
        "--source",
        "agent_session",
        "--basis",
        "The team agreed to learn from agent sessions.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    writeFileSync(
      path.join(repo, "chat.json"),
      JSON.stringify({
        sessionId: "consent-lock-race",
        messages: [{ role: "user", text: "Keep field labels visible." }],
      }),
    )
    await ok(repo, [
      "import",
      "agent-session",
      "chat.json",
      "--grant",
      chatGrant.id,
      "--actor",
      "agent:copilot",
    ])
    await ok(repo, [
      "accept",
      proposal.id,
      "--digest",
      proposal.reviewDigest,
      "--by",
      "github:ana-designer",
    ])
    const grant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "evaluation",
        "--source",
        "hub_review_comments",
        "--source",
        "agent_session",
        "--basis",
        "The team agreed to evaluate agent-session evidence.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    writeFileSync(path.join(repo, "prototype.txt"), "A committed prototype change.\n")
    execFileSync("git", ["-C", repo, "add", "prototype.txt"])
    execFileSync("git", [
      "-C",
      repo,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "-qm",
      "Prototype",
    ])
    const commitSha = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim()
    const directory = path.join(repo, ".replica", "learning")
    const finish = Promise.withResolvers()
    const running = createFileLock({ path: path.join(directory, "analysis.lock") }).run(
      () => finish.promise,
    )
    let mcp
    let analysisFinished
    try {
      await waitFor(() => existsSync(path.join(directory, "analysis.lock")), "the active lock")
      mcp = await connect(repo, ["--actor", "agent:copilot"], {
        startAnalysis: async (options) => {
          const child = await startAnalysis({
            ...options,
            env: { ...options.env, TMPDIR: process.env.TMPDIR },
          })
          analysisFinished = new Promise((resolve) => child.once("close", resolve))
          return child
        },
      })
      const guidance = (await mcp.call("get_guidance", { task: "Build the form" })).data
      const report = await mcp.call("report_usage", {
        reportId: "consent-lock-race",
        guidanceIds: [guidance.guidanceId],
        commitSha,
        used: guidance.learnings.map(({ deliveryId }) => ({ deliveryId })),
      })
      assert.equal(report.data.stored, true)
      await waitFor(
        () =>
          readdirSync(directory).some(
            (name) => name.startsWith("analysis-waiting-") && name.endsWith(".lock"),
          ),
        "the analysis queued behind the lock",
      )
      assert.equal(await mcp.close(), 0)
      mcp = undefined
      await ok(repo, [
        "grants",
        "withdraw",
        grant.id,
        "--purpose",
        "evaluation",
        "--by",
        "github:ana-designer",
      ])
      finish.resolve()
      await running
      await analysisFinished

      const log = path.join(directory, "analysis.log")
      assert.match(
        readFileSync(log, "utf8"),
        /Agent-session evaluation needs an active unbounded grant because commit evidence time is unknown/,
      )
      assert.doesNotMatch(readFileSync(log, "utf8"), /No one is signed in to Copilot here/)
      const activity = readFileSync(path.join(directory, "activity.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
      assert.equal(activity.at(-1).state, "failed")
      assert.ok(activity.at(-1).commentsLabeled > 0)
      assert.match(readFileSync(log, "utf8"), /Analysis from/)
    } finally {
      finish.resolve()
      await running
      if (mcp) await mcp.close()
      if (analysisFinished) await analysisFinished
    }
  })

  it("finishes submitted analysis after its MCP server closes", async () => {
    const repo = configured("mcp-analysis-close")
    const grant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "review",
        "--source",
        "agent_session",
        "--basis",
        "The team agreed to learn from agent sessions.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    let analysisFinished
    const mcp = await connect(repo, ["--actor", "agent:copilot", "--grant", grant.id], {
      startAnalysis: async (options) => {
        const child = await startAnalysis(options)
        analysisFinished = new Promise((resolve) => child.once("close", resolve))
        return child
      },
    })
    const submitted = await mcp.call("submit_session", {
      sessionId: "analysis-close-session",
      messages: [{ role: "user", text: "Keep the labels visible." }],
    })
    assert.equal(submitted.error, undefined)
    assert.equal(await mcp.close(), 0)
    await analysisFinished

    const directory = path.join(repo, ".replica", "learning")
    const activity = path.join(directory, "activity.jsonl")
    await waitFor(
      () => existsSync(activity) && readFileSync(activity, "utf8").length > 0,
      "analysis",
    )
    const run = JSON.parse(readFileSync(activity, "utf8").trim().split("\n").at(-1))
    assert.equal(run.state, "succeeded")
  })

  it("finishes capped analysis passes after its MCP server closes", async () => {
    const repo = configured("mcp-analysis-capped-close")
    const grant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "review",
        "--source",
        "agent_session",
        "--basis",
        "The team agreed to learn from agent sessions.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    const mcp = await connect(repo, ["--manual", "--actor", "agent:copilot", "--grant", grant.id])
    let finished
    try {
      const submitted = await mcp.call("submit_session", {
        sessionId: "capped-session",
        messages: Array.from({ length: 401 }, (_, index) => ({
          role: "user",
          text: `Feedback ${index}`,
        })),
      })
      assert.equal(submitted.error, undefined, submitted.data)
      const child = await startAnalysis({
        cwd: repo,
        env: process.env,
        dataDirectory: path.join(repo, ".replica", "learning"),
        args: ["--grant", grant.id, "--expected-origin", "acme/checkout-prototypes", "--wait"],
      })
      finished = new Promise((resolve) => child.once("close", resolve))
    } finally {
      assert.equal(await mcp.close(), 0)
    }
    assert.equal(await finished, 0)
    const activity = readFileSync(path.join(repo, ".replica", "learning", "activity.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
    assert.ok(activity.length >= 2)
    assert.ok(activity.every((run) => run.state === "succeeded"))
    assert.equal(
      activity.reduce((sum, run) => sum + run.commentsLabeled, 0),
      401,
    )
  })

  it("returns saved chats before a worker slot opens and analyzes them after the server exits", async () => {
    const repo = configured("mcp-chat-analysis-coalesced")
    const started = path.join(repo, "labeling-started")
    const release = path.join(repo, "release-labeling")
    writeFileSync(
      path.join(repo, "tools", "labeler.mjs"),
      `import { existsSync, writeFileSync } from "node:fs"\n${LABELER.replace(
        "async label({ threads }) {",
        `async label({ threads }) {
          if (!existsSync(${JSON.stringify(started)})) {
            writeFileSync(${JSON.stringify(started)}, "")
            while (!existsSync(${JSON.stringify(release)}))
              await new Promise((resolve) => setTimeout(resolve, 10))
          }`,
      )}`,
    )
    await ok(repo, [
      "grants",
      "add",
      "--purpose",
      "review",
      "--source",
      "agent_session",
      "--basis",
      "The team agreed to learn from agent sessions.",
      "--by",
      "github:ana-designer",
    ])
    const directory = path.join(repo, ".replica", "learning")
    const slot = Date.now() + 10_000
    assert.equal(await reserveAnalysisStart(directory, slot - 10_000), 0)
    let mcp
    try {
      mcp = await connect(repo, ["--actor", "agent:copilot"], { separateProcess: true })
      const messages = []
      for (let index = 0; index < 8; index++) {
        messages.push({ role: "user", text: `Feedback ${index}` })
        const result = await promptly(
          mcp.call("submit_session", { sessionId: "coalesced", messages }),
          "submit_session",
        )
        assert.equal(result.error, undefined, result.data)
      }
      const observations = (
        await ok(repo, ["observations", "--purpose", "review", "--json"])
      ).json()
      assert.equal(observations.events.filter((event) => event.type === "user_message").length, 8)
      assert.equal(await promptly(mcp.close(), "MCP server exit"), 0)
      mcp = undefined
      assert.ok(Date.now() < slot, "The server must exit before the worker slot opens.")
      await waitFor(() => existsSync(started), "the first analysis", 20_000)
      assert.ok(Date.now() >= slot, "Analysis must wait for the worker slot.")
      mcp = await connect(repo, ["--actor", "agent:copilot"], { separateProcess: true })
      messages.push({ role: "user", text: "Feedback added during analysis" })
      const later = await promptly(
        mcp.call("submit_session", { sessionId: "coalesced", messages }),
        "a submission during analysis",
      )
      assert.equal(later.error, undefined, later.data)
      assert.equal(await promptly(mcp.close(), "MCP server exit"), 0)
      mcp = undefined
      writeFileSync(release, "")
      const activity = path.join(directory, "activity.jsonl")
      await waitFor(
        () => {
          if (!existsSync(activity)) return false
          return (
            readFileSync(activity, "utf8")
              .trim()
              .split("\n")
              .filter(Boolean)
              .map((line) => JSON.parse(line))
              .reduce((sum, run) => sum + run.commentsLabeled, 0) >= 9
          )
        },
        "analysis of all saved chats",
        25_000,
      )
      const analyzed = (await ok(repo, ["observations", "--purpose", "review", "--json"])).json()
      assert.equal(analyzed.events.filter((event) => event.type === "annotation").length, 9)
    } finally {
      writeFileSync(release, "")
      if (mcp) await mcp.stop()
      await stopTestScheduler(directory)
    }
  })

  it("waits for labeling to finish before redacting its evidence", async () => {
    const repo = configured("label-redaction-lock")
    const started = path.join(repo, "labeling-started")
    const release = path.join(repo, "release-labeling")
    writeFileSync(
      path.join(repo, "tools", "labeler.mjs"),
      `import { existsSync, writeFileSync } from "node:fs"\n${LABELER.replace(
        "async label({ threads }) {",
        `async label({ threads }) {
          writeFileSync(${JSON.stringify(started)}, "")
          while (!existsSync(${JSON.stringify(release)}))
            await new Promise((resolve) => setTimeout(resolve, 10))
        `,
      )}`,
    )
    const grant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "review",
        "--purpose",
        "instruction",
        "--source",
        "hub_review_comments",
        "--basis",
        "The team agreed to review Hub comments.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    await ok(repo, [
      "import",
      "hub-comments",
      "week-1.json",
      "--grant",
      grant.id,
      "--actor",
      "agent:copilot",
    ])
    const comment = (await ok(repo, ["observations", "--json"]))
      .json()
      .events.find((event) => event.type === "human_comment")
    let labelResult
    const labeling = cli(repo, ["label", "--json"]).then((result) => {
      labelResult = result
      return result
    })

    try {
      await waitFor(
        () => existsSync(started) || labelResult !== undefined,
        "labeling to start or finish",
      )
      assert.ok(existsSync(started), `Labeling ended early: ${labelResult?.stderr}`)
      let redactionFinished = false
      const redaction = cli(repo, [
        "redact",
        comment.id,
        "--by",
        "github:ana-designer",
        "--reason",
        "The author asked.",
      ]).then((result) => {
        redactionFinished = true
        return result
      })
      await setTimeout(50)
      assert.equal(redactionFinished, false)
      writeFileSync(release, "")
      const [labeled, redacted] = await Promise.all([labeling, redaction])
      assert.equal(labeled.code, 0, labeled.stderr)
      assert.equal(redacted.code, 0, redacted.stderr)
    } finally {
      if (!existsSync(release)) writeFileSync(release, "")
      await labeling
    }
  })

  it("recovers queued analysis after its scheduler crashes without saving credentials", async () => {
    const repo = configured("mcp-analysis-scheduler-crash")
    const grants = []
    for (const basis of [
      "The team agreed to learn from agent sessions.",
      "Another grant also permits agent-session learning.",
    ]) {
      grants.push(
        (
          await ok(repo, [
            "grants",
            "add",
            "--purpose",
            "review",
            "--source",
            "agent_session",
            "--basis",
            basis,
            "--by",
            "github:ana-designer",
            "--json",
          ])
        ).json(),
      )
    }
    const directory = path.join(repo, ".replica", "learning")
    const args = ["--actor", "agent:copilot", "--grant", grants[0].id]
    const credentials = ["test-copilot-token-for-recovery", "test-private-env-for-recovery"]
    const env = {
      ...process.env,
      COPILOT_GITHUB_TOKEN: credentials[0],
      REPLICA_TEST_PRIVATE_MARKER: credentials[1],
    }
    const schedulerFile = path.join(
      directory,
      `analysis-queue-deferred-scheduler-${createHash("sha256").update(hostname()).digest("hex")}.json`,
    )
    const slot = Date.now() + 10_000
    assert.equal(await reserveAnalysisStart(directory, slot - 10_000), 0)
    let mcp
    let manual
    let otherScope
    let crashedPid
    try {
      mcp = await connect(repo, args, { separateProcess: true, env })
      const submitted = await promptly(
        mcp.call("submit_session", {
          sessionId: "scheduler-crash",
          messages: [{ role: "user", text: "Keep field labels visible." }],
        }),
        "submit_session",
      )
      assert.equal(submitted.error, undefined, submitted.data)
      assert.equal(await promptly(mcp.close(), "MCP server exit"), 0)
      mcp = undefined
      assert.ok(Date.now() < slot, "The scheduler must crash before the worker slot opens.")
      const pendingFile = readdirSync(directory)
        .filter((name) => /^analysis-queue-[0-9a-f]{64}\.json$/.test(name))
        .map((name) => path.join(directory, name))
        .find((file) => JSON.parse(readFileSync(file, "utf8")).pending?.cwd === realpathSync(repo))
      assert.ok(pendingFile, "The deferred job must be saved before the scheduler crashes.")
      const scheduler = JSON.parse(readFileSync(schedulerFile, "utf8"))
      assert.equal(scheduler.host, hostname())
      assert.ok(Number.isSafeInteger(scheduler.pid) && scheduler.pid > 0)
      assert.notEqual(scheduler.pid, process.pid)
      crashedPid = await stopTestScheduler(directory, "SIGKILL")
      assert.equal(crashedPid, scheduler.pid)
      await waitFor(() => {
        try {
          process.kill(crashedPid, 0)
          return false
        } catch (error) {
          if (error.code === "ESRCH") return true
          throw error
        }
      }, "the crashed scheduler to exit")

      for (const name of readdirSync(directory).filter(
        (name) => name.startsWith("analysis-queue-") && name.endsWith(".json"),
      )) {
        const content = readFileSync(path.join(directory, name))
        for (const credential of credentials) assert.equal(content.includes(credential), false)
      }

      const activity = path.join(directory, "activity.jsonl")
      manual = await connect(repo, [...args, "--manual"], { separateProcess: true, env })
      otherScope = await connect(repo, ["--actor", "agent:copilot", "--grant", grants[1].id], {
        separateProcess: true,
        env,
      })
      await setTimeout(Math.max(0, slot - Date.now()) + 2000)
      assert.ok(
        !existsSync(activity),
        "Manual and differently scoped servers must not recover work.",
      )
      assert.equal(await promptly(manual.close(), "manual MCP server exit"), 0)
      manual = undefined
      assert.equal(await promptly(otherScope.close(), "differently scoped MCP server exit"), 0)
      otherScope = undefined

      mcp = await connect(repo, args, { separateProcess: true, env })
      await waitFor(
        () => {
          if (!existsSync(activity)) return false
          return readFileSync(activity, "utf8")
            .trim()
            .split("\n")
            .filter(Boolean)
            .some((line) => JSON.parse(line).commentsLabeled === 1)
        },
        "the recovered analysis",
        25_000,
      )
      assert.ok(Date.now() >= slot, "Analysis must wait for the worker slot.")
      assert.equal(await promptly(mcp.close(), "restarted MCP server exit"), 0)
      mcp = undefined
      await waitFor(
        () => JSON.parse(readFileSync(pendingFile, "utf8")).pid === undefined,
        "the recovered worker to finish",
      )
      assert.equal(JSON.parse(readFileSync(pendingFile, "utf8")).pending, undefined)
      for (const name of readdirSync(directory).filter(
        (name) => name.startsWith("analysis-queue-") && name.endsWith(".json"),
      )) {
        const content = readFileSync(path.join(directory, name))
        for (const credential of credentials) assert.equal(content.includes(credential), false)
      }
    } finally {
      if (mcp) await mcp.stop()
      if (manual) await manual.stop()
      if (otherScope) await otherScope.stop()
      if (existsSync(schedulerFile)) {
        const state = JSON.parse(readFileSync(schedulerFile, "utf8"))
        if (state.pid !== crashedPid) await stopTestScheduler(directory)
      }
    }
  })

  it("returns saved usage before a worker slot opens and analyzes it after the server exits", async () => {
    const repo = configured("mcp-report-analysis-coalesced")
    const { proposal } = await learnFromReviews(repo)
    await ok(repo, [
      "accept",
      proposal.id,
      "--digest",
      proposal.reviewDigest,
      "--by",
      "github:ana-designer",
    ])
    await ok(repo, [
      "grants",
      "add",
      "--purpose",
      "evaluation",
      "--source",
      "agent_session",
      "--basis",
      "The team agreed to evaluate agent sessions.",
      "--by",
      "github:ana-designer",
    ])
    writeFileSync(path.join(repo, "prototype.txt"), "A prototype change.\n")
    execFileSync("git", ["-C", repo, "add", "prototype.txt"])
    execFileSync("git", [
      "-C",
      repo,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "-qm",
      "Prototype",
    ])
    const commitSha = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim()
    const directory = path.join(repo, ".replica", "learning")
    const slot = Date.now() + 10_000
    assert.equal(await reserveAnalysisStart(directory, slot - 10_000), 0)
    let mcp
    try {
      mcp = await connect(repo, ["--actor", "agent:copilot"], { separateProcess: true })
      const guidance = await mcp.call("get_guidance", { task: "Build the form" })
      assert.equal(guidance.error, undefined, guidance.data)
      for (let index = 0; index < 8; index++) {
        const report = await promptly(
          mcp.call("report_usage", {
            reportId: `coalesced-report-${index}`,
            guidanceIds: [guidance.data.guidanceId],
            commitSha,
            used: [],
          }),
          "report_usage",
        )
        assert.equal(report.data.stored, true)
      }
      const { reports } = (await ok(repo, ["usage", "--commit", commitSha, "--json"])).json()
      assert.equal(reports.length, 8)
      assert.equal(await promptly(mcp.close(), "MCP server exit"), 0)
      mcp = undefined
      assert.ok(Date.now() < slot, "The server must exit before the worker slot opens.")
      const activityFile = path.join(directory, "activity.jsonl")
      await waitFor(
        () => existsSync(activityFile) && readFileSync(activityFile, "utf8").trim().length > 0,
        "analysis of the saved reports",
        20_000,
      )
      assert.ok(Date.now() >= slot, "Analysis must wait for the worker slot.")
      const activity = readFileSync(activityFile, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
      assert.ok(activity.length > 0)
      assert.ok(activity.every((run) => run.state === "succeeded"))
    } finally {
      if (mcp) await mcp.stop()
      await stopTestScheduler(directory)
    }
  })

  it("keeps waiting analyses for different repositories separate in a shared store", async () => {
    const firstRepo = checkout("analyze-shared-first")
    const secondRepo = checkout("analyze-shared-second")
    const directory = path.join(work, "analyze-shared-store")
    mkdirSync(directory)
    chmodSync(directory, 0o700)
    const store = ["--dir", directory]
    const firstScope = ["--repository", "github.com/repositories/123456"]
    const secondScope = ["--repository", "github.com/repositories/654321"]
    const finish = Promise.withResolvers()
    const running = createFileLock({ path: path.join(directory, "analysis.lock") }).run(
      () => finish.promise,
    )
    let first
    let second
    try {
      await waitFor(
        () => existsSync(path.join(directory, "analysis.lock")),
        "the active shared-store analysis lock",
      )
      first = cli(firstRepo, ["analyze", ...store, ...firstScope, "--json"])
      await waitFor(
        () =>
          readdirSync(directory).some(
            (name) => name.startsWith("analysis-waiting-") && name.endsWith(".lock"),
          ),
        "the queued shared-store analysis lock",
      )
      second = cli(secondRepo, ["analyze", ...store, ...secondScope, "--json"])
      const early = await Promise.race([
        second.then(() => "finished"),
        setTimeout(100).then(() => "still waiting"),
      ])
      assert.equal(early, "still waiting")
    } finally {
      finish.resolve()
      await running
      await Promise.all([first, second].filter(Boolean))
    }
    const [firstResult, secondResult] = await Promise.all([first, second])
    assert.equal(firstResult.code, 0, firstResult.stderr)
    assert.equal(secondResult.code, 0, secondResult.stderr)
  })

  it("prints what labeling cost", async () => {
    const repo = configured("labeler-text")
    const grant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "review",
        "--basis",
        "Test.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    await ok(repo, ["import", "hub-comments", "week-1.json", "--grant", grant.id])
    const { stdout } = await ok(repo, ["label", "--limit", "3"])
    assert.match(
      stdout,
      /Fixture labeler labeled 3 of 3 comment\(s\); 0 did not need a design label\./,
    )
    assert.match(stdout, /more comment\(s\) wait for the next run/)
    assert.match(stdout, /Usage: 1 request\(s\) to fixture-model, 120 tokens, 0\.0025 AI credits/)
  })

  it("reports whether the labeler answers", async () => {
    const repo = configured("labeler-status")
    const status = (await ok(repo, ["copilot", "status", "--json"])).json()
    assert.equal(status.signedIn, true)
    assert.deepEqual(status.models, ["fixture-model"])
  })

  it("refuses a request limit that is not a positive whole number", async () => {
    const repo = configured("labeler-requests")
    assert.equal((await cli(repo, ["label", "--max-requests", "0"])).code, 2)
  })

  it("labels as itself, not as someone named with --actor", async () => {
    const repo = configured("labeler-actor")
    const result = await cli(repo, ["label", "--actor", "agent:someone"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /The labeler labels as itself/)
  })

  it("caps actual labeler invocations per command and leaves skipped groups for another command", async () => {
    const repo = configured("labeler-max-requests")
    const log = weekOneLog()
    for (const call of log.calls)
      for (const root of call.result.threads ?? (call.result.thread ? [call.result.thread] : [])) {
        root.body = "Long design feedback. ".repeat(120)
        for (const reply of root.replies) reply.body = "Long reply feedback. ".repeat(120)
      }
    writeFileSync(path.join(repo, "week-1.json"), JSON.stringify(log))
    await learnFromReviews(repo)
    const first = (
      await ok(repo, ["label", "--limit", "400", "--max-requests", "1", "--json"])
    ).json()
    assert.equal(first.usage.requests, 1)
    assert.ok(first.considered > 1)
    assert.equal(first.considered, first.labeled)
    assert.ok(first.remaining > 0)
    const second = (await ok(repo, ["label", "--max-requests", "1", "--json"])).json()
    assert.equal(second.usage.requests, 1)
    assert.equal(second.considered, first.remaining)
    assert.equal(second.remaining, 0)
    for (const value of ["0", "-1", "1.5", "NaN", "Infinity", "9007199254740992"])
      assert.equal((await cli(repo, ["label", "--max-requests", value])).code, 2)
    assert.equal(
      (await cli(repo, ["label", "labels.json", "--actor", "agent:review", "--max-requests", "1"]))
        .code,
      2,
    )
  })

  it("returns reported usage with an explicit JSON error and nonzero status after a later group fails", async () => {
    const repo = configured("labeler-partial-usage")
    const log = weekOneLog()
    for (const call of log.calls)
      for (const root of call.result.threads ?? (call.result.thread ? [call.result.thread] : [])) {
        root.body = "Long design feedback. ".repeat(120)
        for (const reply of root.replies) reply.body = "Long reply feedback. ".repeat(120)
      }
    writeFileSync(path.join(repo, "week-1.json"), JSON.stringify(log))
    await learnFromReviews(repo)
    writeFileSync(
      path.join(repo, "tools", "labeler.mjs"),
      LABELER.replace("return {\n    manifest", "let calls = 0\n  return {\n    manifest").replace(
        "async label({ threads }) {",
        `async label({ threads }) {
        if (++calls === 2) throw Object.assign(new Error("Second group failed."), { code: "unavailable" })
      `,
      ),
    )
    const failed = await cli(repo, ["label", "--json"])
    assert.equal(failed.code, 1)
    const report = failed.json()
    assert.equal(report.error.code, "unavailable")
    assert.match(report.error.message, /Second group failed/)
    assert.equal(report.usage.requests, 1)
    assert.equal(report.usage.nanoAiu, 2500000)
    assert.ok(report.labeled > 0)
    assert.ok(report.remaining > 0)
    assert.match(failed.stderr, /unavailable.*Second group failed/)
    const resumed = (await ok(repo, ["label", "--max-requests", "1", "--json"])).json()
    assert.equal(resumed.considered, report.remaining)
    assert.equal(resumed.remaining, 0)
  })

  it("emits usage with an explicit error only after a successful labeling result fails to close", async () => {
    const repo = configured("labeler-close-result")
    await learnFromReviews(repo)
    writeFileSync(
      path.join(repo, "tools", "labeler.mjs"),
      LABELER.replace(
        "manifest:",
        'async close() { throw new Error("Close failed.") },\n    manifest:',
      ),
    )
    const failed = await cli(repo, ["label", "--json"])
    assert.equal(failed.code, 1)
    const report = failed.json()
    assert.equal(report.error.code, "unavailable")
    assert.equal(report.error.message, "Close failed.")
    assert.equal(report.cleanupError, "Close failed.")
    assert.equal(report.usage.requests, 1)
    assert.equal(report.usage.nanoAiu, 2500000)
    assert.equal(report.labeled, report.considered)
    assert.equal(report.remaining, 0)
    assert.match(failed.stderr, /unavailable.*Close failed/)
  })

  it("preserves an authorization error and reported usage when closing also fails", async () => {
    const repo = configured("labeler-close-authorization")
    await learnFromReviews(repo)
    writeFileSync(
      path.join(repo, "tools", "labeler.mjs"),
      LABELER.replace(
        "manifest:",
        'async close() { throw new Error("Cleanup failed.") },\n    manifest:',
      ).replace(
        "async label({ threads }) {",
        `async label({ threads }) {
          throw Object.assign(new Error("Connection revoked."), {
            code: "unauthorized",
            details: { usage: [{model:"fixture-model", inputTokens:7, outputTokens:2, nanoAiu:11}] }
          })
        `,
      ),
    )
    const failed = await cli(repo, ["label", "--json"])
    assert.equal(failed.code, 1)
    const report = failed.json()
    assert.equal(report.error.code, "unauthorized")
    assert.equal(report.error.message, "Connection revoked.")
    assert.equal(report.cleanupError, "Cleanup failed.")
    assert.equal(report.usage.requests, 1)
    assert.equal(report.usage.nanoAiu, 11)
    assert.equal(report.labeled, 0)
    assert.ok(report.remaining > 0)
    assert.match(failed.stderr, /unauthorized.*Connection revoked/)
  })

  it("preserves refusal and explains unknown usage when the failure report is malformed", async () => {
    const repo = configured("labeler-malformed-failure-usage")
    await learnFromReviews(repo)
    writeFileSync(
      path.join(repo, "tools", "labeler.mjs"),
      LABELER.replace(
        "async label({ threads }) {",
        `async label({ threads }) {
          throw Object.assign(new Error("Connection revoked."), {
            code: "unauthorized", details: { usage: [{model:"fixture-model", nanoAiu:1.5}] }
          })
        `,
      ),
    )

    const failed = await cli(repo, ["label", "--json"])

    assert.equal(failed.code, 1)
    const report = failed.json()
    assert.equal(report.error.code, "unauthorized")
    assert.equal(report.error.message, "Connection revoked.")
    assert.match(report.usageError, /usage.*unknown/i)
    assert.equal(report.usage.requests, 0)
    assert.equal(report.usage.nanoAiu, 0)
    assert.equal(report.labeled, 0)
    assert.ok(report.remaining > 0)
    assert.match(failed.stderr, /unauthorized.*Connection revoked/)
    const text = await cli(repo, ["label"])
    assert.equal(text.code, 1)
    assert.match(text.stderr, /usage.*unknown/i)
    assert.match(text.stderr, /unauthorized.*Connection revoked/)
  })

  it("preserves JSON partial reports when a labeler or close throws a non-Error", async () => {
    for (const stage of ["label", "close"]) {
      const repo = configured(`labeler-nonerror-${stage}`)
      await learnFromReviews(repo)
      const source =
        stage === "close"
          ? LABELER.replace("manifest:", "async close() { throw null },\n    manifest:")
          : LABELER.replace(
              "async label({ threads }) {",
              "async label({ threads }) { throw undefined;",
            )
      writeFileSync(path.join(repo, "tools", "labeler.mjs"), source)
      const failed = await cli(repo, ["label", "--json"])
      assert.equal(failed.code, 1)
      const report = failed.json()
      assert.equal(report.error.code, "unavailable")
      assert.equal(typeof report.error.message, "string")
      assert.equal(report.usage.requests, stage === "close" ? 1 : 0)
      if (stage === "close") assert.equal(typeof report.cleanupError, "string")
    }
  })

  it("keeps pre-labeling failures JSON-empty and reports cleanup failure without replacing them", async () => {
    const repo = configured("labeler-close-before-result")
    writeFileSync(
      path.join(repo, "tools", "labeler.mjs"),
      LABELER.replace(
        "manifest:",
        'async close() { throw new Error("Cleanup failed.") },\n    manifest:',
      ),
    )
    const failed = await cli(repo, ["label", "--limit", "0", "--json"])
    assert.equal(failed.code, 2)
    assert.equal(failed.stdout, "")
    assert.match(failed.stderr, /labeler did not close: Cleanup failed/)
    assert.match(failed.stderr, /--limit must be a positive whole number/)
  })
})

describe("replica-learning CLI: a store a host names", () => {
  const HOSTED = ["--repository", "github.com/repositories/123456"]

  function hostedLog(log) {
    for (const call of log.calls) call.result.target.repository = "repositories/123456"
    return log
  }

  it("opens a store that no checkout holds", async () => {
    const outside = mkdtempSync(path.join(tmpdir(), "replica-learning-hosted-"))
    try {
      writeFileSync(path.join(outside, "week-1.json"), JSON.stringify(hostedLog(weekOneLog())))
      const store = ["--dir", "stores/42", ...HOSTED]
      const grant = (
        await ok(outside, [
          "grants",
          "add",
          "--purpose",
          "review",
          "--basis",
          "A Hub administrator turned on Learnings.",
          "--by",
          "github:ana-designer",
          ...store,
          "--json",
        ])
      ).json()
      const imported = (
        await ok(outside, [
          "import",
          "hub-comments",
          "week-1.json",
          "--grant",
          grant.id,
          ...store,
          "--json",
        ])
      ).json()
      assert.ok(imported.addedEpisodes > 0)
      assert.ok(existsSync(path.join(outside, "stores", "42", "learning.sqlite")))
      const doctor = await ok(outside, ["doctor", ...store])
      assert.match(doctor.stdout, /Checkout: none; the program that ran this command names/)
      assert.match(doctor.stdout, /Scope: github\.com\/repositories\/123456 from --repository/)
      assert.match(doctor.stdout, /Data placement: outside any checkout/)
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it("keeps agent screenshots only under an active grant that covers when they were taken", async () => {
    const outside = mkdtempSync(path.join(tmpdir(), "replica-learning-hosted-"))
    try {
      writeFileSync(path.join(outside, "week-1.json"), JSON.stringify(hostedLog(weekOneLog())))
      writeFileSync(path.join(outside, "labels.json"), JSON.stringify(weekOneLabels()))
      const store = ["--dir", "stores/42", ...HOSTED]
      const reviews = (
        await ok(outside, [
          "grants",
          "add",
          "--purpose",
          "review",
          "--purpose",
          "instruction",
          "--basis",
          "A Hub administrator turned on Learnings.",
          "--by",
          "github:ana-designer",
          ...store,
          "--json",
        ])
      ).json()
      await ok(outside, ["import", "hub-comments", "week-1.json", "--grant", reviews.id, ...store])
      await ok(outside, ["label", "labels.json", "--actor", "agent:copilot", ...store])
      const [proposal] = (
        await ok(outside, [
          "consolidate",
          ...WINDOW,
          "--actor",
          "agent:copilot",
          ...store,
          "--json",
        ])
      ).json().proposals
      await ok(outside, [
        "accept",
        proposal.id,
        "--digest",
        proposal.reviewDigest,
        "--by",
        "github:ana-designer",
        ...store,
      ])
      const recalled = (await ok(outside, ["recall", ...store, "--json"])).json()
      const screenshots = (
        await ok(outside, [
          "grants",
          "add",
          "--purpose",
          "evaluation",
          "--source",
          "agent_screenshots",
          "--basis",
          "A repository administrator allowed screenshot capture and automated review.",
          "--by",
          "github:ana-designer",
          ...store,
          "--json",
        ])
      ).json()
      function writeReport(reportId) {
        writeFileSync(
          path.join(outside, "report.json"),
          JSON.stringify({
            reportId,
            guidanceIds: [recalled.guidanceId],
            commitSha: "a".repeat(40),
            used: [
              {
                deliveryId: recalled.memories[0].deliveryId,
                after: {
                  data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString(
                    "base64",
                  ),
                  route: "/checkout",
                  viewport: { width: 1280, height: 800 },
                  theme: "light",
                  capturedAt: "2026-10-09T12:00:00.000000Z",
                },
              },
            ],
          }),
        )
      }
      const report = ["report-usage", "report.json", "--actor", "agent:copilot", ...store]

      writeReport("report-1")
      const refused = await cli(outside, report)
      assert.match(refused.stderr, /Screenshots are not allowed for this repository/)
      assert.equal(
        (await ok(outside, [...report, "--grant", screenshots.id, "--json"])).json().stored,
        true,
      )
      assert.equal(existsSync(path.join(outside, "stores", "42", "evidence")), false)
      const later = (
        await ok(outside, [
          "grants",
          "add",
          "--purpose",
          "evaluation",
          "--source",
          "agent_screenshots",
          "--evidence-from",
          "2026-10-10T00:00:00Z",
          "--basis",
          "A repository administrator allowed screenshots taken from October 10.",
          "--by",
          "github:ana-designer",
          ...store,
          "--json",
        ])
      ).json()
      writeReport("report-2")
      const early = await cli(outside, [...report, "--grant", later.id])
      assert.match(early.stderr, /Screenshots are not allowed for this repository/)
      await ok(outside, [
        "grants",
        "withdraw",
        screenshots.id,
        "--purpose",
        "evaluation",
        "--by",
        "github:ana-designer",
        ...store,
      ])
      writeReport("report-1")
      const retried = await cli(outside, [...report, "--grant", screenshots.id])
      assert.match(retried.stderr, /Screenshots are not allowed for this repository/)
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it("deletes one repository's records only after a person names it", async () => {
    const outside = mkdtempSync(path.join(tmpdir(), "replica-learning-hosted-"))
    try {
      const target = ["--dir", "stores/42", ...HOSTED]
      const other = ["--dir", "stores/42", "--repository", "github.com/repositories/654321"]
      for (const store of [target, other])
        await ok(outside, [
          "grants",
          "add",
          "--purpose",
          "review",
          "--basis",
          "A Hub administrator turned on Learnings.",
          "--by",
          "github:ana-designer",
          ...store,
        ])

      const unconfirmed = await cli(outside, [
        "delete-repository",
        "--by",
        "github:ana-designer",
        ...target,
      ])
      assert.match(unconfirmed.stderr, /Confirm with --confirm/)
      const agent = await cli(outside, [
        "delete-repository",
        "--by",
        "agent:copilot",
        "--confirm",
        "repositories/123456",
        ...target,
      ])
      assert.match(agent.stderr, /human_required/)
      await ok(outside, [
        "delete-repository",
        "--by",
        "github:ana-designer",
        "--confirm",
        "repositories/123456",
        ...target,
      ])

      assert.deepEqual((await ok(outside, ["grants", "list", ...target, "--json"])).json(), [])
      assert.equal((await ok(outside, ["grants", "list", ...other, "--json"])).json().length, 1)
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it("removes one deleted Hub comment by its ID, with no import and no active grant", async () => {
    const outside = mkdtempSync(path.join(tmpdir(), "replica-learning-hosted-"))
    try {
      writeFileSync(path.join(outside, "week-1.json"), JSON.stringify(hostedLog(weekOneLog())))
      writeFileSync(path.join(outside, "week-2.json"), JSON.stringify(hostedLog(weekTwoLog())))
      writeFileSync(path.join(outside, "labels.json"), JSON.stringify(weekOneLabels()))
      const store = ["--dir", "stores/42", ...HOSTED]
      const by = ["--by", "github:ana-designer"]
      const redact = ["redact", "--comment", "112", ...by, ...store]
      // Learnings was never on: nothing is removed, and no store is created.
      assert.equal((await ok(outside, [...redact, "--json"])).json().removed, 0)
      assert.equal(existsSync(path.join(outside, "stores", "42", "learning.sqlite")), false)

      const grant = (
        await ok(outside, [
          "grants",
          "add",
          "--purpose",
          "review",
          "--basis",
          "A Hub administrator turned on Learnings.",
          ...by,
          ...store,
          "--json",
        ])
      ).json()
      await ok(outside, ["import", "hub-comments", "week-1.json", "--grant", grant.id, ...store])
      await ok(outside, ["label", "labels.json", "--actor", "agent:copilot", ...store])
      await ok(outside, ["import", "hub-comments", "week-2.json", "--grant", grant.id, ...store])
      await ok(outside, ["grants", "withdraw", grant.id, "--purpose", "review", ...by, ...store])
      for (const args of [
        ["--comment", "abc", ...by],
        ["ev_aaaaaaaa1", "--comment", "112", ...by],
        ["--comment", "112"],
      ])
        assert.equal((await cli(outside, ["redact", ...args, ...store])).code, 2, args.join(" "))
      const byAgent = await cli(outside, [
        "redact",
        "--comment",
        "112",
        "--by",
        "agent:copilot",
        ...store,
      ])
      assert.equal(byAgent.code, 1)
      assert.match(byAgent.stderr, /human_required/)

      const removed = (await ok(outside, [...redact, "--json"])).json()
      assert.equal(removed.commentId, 112)
      assert.equal(removed.removed, 3)
      assert.equal(removed.redacted.length, 3)
      assert.match((await ok(outside, redact)).stdout, /Nothing to remove/)
      for (const commentId of ["112", "999999"]) {
        const again = await ok(outside, [
          "redact",
          "--comment",
          commentId,
          ...by,
          ...store,
          "--json",
        ])
        assert.equal(again.json().removed, 0)
      }
      assert.match((await ok(outside, ["verify", ...store])).stdout, /Every record verifies/)
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it("names the repository instead of the checkout it runs in", async () => {
    const repo = checkout("hosted-elsewhere")
    const doctor = await ok(repo, [
      "doctor",
      "--dir",
      ".replica/hosted",
      "--repository",
      "github.com/repositories/654321",
    ])
    assert.match(doctor.stdout, /Scope: github\.com\/repositories\/654321 from --repository/)
  })

  it("keeps a store inside a checkout only where Git ignores it", async () => {
    const repo = checkout("hosted-storage", { ignore: false })
    writeFileSync(path.join(repo, ".gitignore"), "storage/\n")
    await ok(repo, ["grants", "list", "--dir", "storage/learning/7", ...HOSTED])
    const committed = await cli(repo, ["grants", "list", "--dir", "data/learning", ...HOSTED])
    assert.equal(committed.code, 1)
    assert.match(committed.stderr, /Git does not ignore it\. Choose a directory Git ignores/)
  })

  it("needs a data directory and a well-formed repository", async () => {
    const repo = checkout("hosted-refusals")
    const undirected = await cli(repo, ["status", ...HOSTED])
    assert.equal(undirected.code, 1)
    assert.match(undirected.stderr, /--repository needs --dir/)
    const malformed = await cli(repo, [
      "status",
      "--dir",
      ".replica/learning",
      "--repository",
      "acme/checkout-prototypes",
    ])
    assert.equal(malformed.code, 1)
    assert.match(malformed.stderr, /--repository must be github\.com\/repositories/)
  })
})

describe("replica-learning CLI: guard rails", () => {
  it("explains its provider, scope, and directory", async () => {
    const repo = checkout("doctor")
    const result = await ok(repo, ["doctor"])
    assert.match(result.stdout, /Scope: github\.com\/repositories\/123456 from git remote origin/)
    assert.match(result.stdout, /Provider: sqlite .* sends data to nothing outside this machine/)
    assert.match(result.stdout, /Consolidator: recurrence/)
  })

  it("refuses to store evidence where Git would commit it", async () => {
    const repo = checkout("not-ignored", { ignore: false })
    const result = await cli(repo, ["grants", "list"])
    assert.equal(result.code, 1)
    assert.match(result.stderr, /Git does not ignore it/)
    const doctor = await cli(repo, ["doctor"])
    assert.equal(doctor.code, 1)
    assert.match(doctor.stdout, /Data placement: NOT ignored by Git/)
    assert.equal(existsSync(path.join(repo, ".replica")), false)
  })

  it("never overwrites an existing export file", async () => {
    const repo = checkout("export-exists")
    await learnFromReviews(repo)
    writeFileSync(path.join(repo, "taken.json"), "{}")
    const result = await cli(repo, [
      "export",
      "--purpose",
      "review",
      "--by",
      "github:ana-designer",
      "--out",
      "taken.json",
    ])
    assert.equal(result.code, 1)
    assert.match(result.stderr, /already exists/)
  })

  it("has no scope without an origin remote", async () => {
    const repo = checkout("no-remote", { remote: null })
    const result = await cli(repo, ["status"])
    assert.equal(result.code, 1)
    assert.match(result.stderr, /no origin remote/)
    const analysis = await cli(repo, ["analyze"])
    assert.equal(analysis.code, 1)
    assert.match(analysis.stderr, /no origin remote/)
    assert.doesNotMatch(analysis.stderr, /TypeError/)
    assert.equal((await cli(repo, ["doctor"])).code, 1)
    const local = checkout("local-remote", { remote: "/srv/git/acme/checkout-prototypes.git" })
    const unusable = await cli(local, ["status"])
    assert.equal(unusable.code, 1)
    assert.match(unusable.stderr, /Cannot read a host and owner\/name/)
  })

  it("never prints credentials from the origin remote", async () => {
    const repo = checkout("credentials", {
      remote: "https://ana:ghp_example_secret@github.com/Acme/checkout-prototypes.git",
    })
    const text = await ok(repo, ["doctor"])
    const json = await ok(repo, ["doctor", "--json"])
    for (const output of [text.stdout, json.stdout])
      assert.ok(!output.includes("ghp_example_secret"), output)
    assert.match(
      text.stdout,
      /Scope: github\.com\/repositories\/123456 from git remote origin \(https:\/\/github\.com\/Acme\/checkout-prototypes\.git\)/,
    )
  })

  it("refuses input that repeats a member name", async () => {
    const repo = checkout("repeated")
    const grant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "review",
        "--basis",
        "Test.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    await ok(repo, ["import", "hub-comments", "week-1.json", "--grant", grant.id])
    writeFileSync(
      path.join(repo, "repeated.json"),
      '{"labels":[{"target":{"commentId":101},"theme":{"key":"a","statement":"A."},"signal":"accessibility","observation":"observed","stance":"supports","stance":"contradicts"}]}',
    )
    const result = await cli(repo, ["label", "repeated.json", "--actor", "agent:copilot"])
    assert.equal(result.code, 1)
    assert.match(result.stderr, /repeats the member name "stance"/)
  })

  it("reads the task from a file or from standard input", async () => {
    const repo = checkout("task-file")
    await learnFromReviews(repo)
    writeFileSync(path.join(repo, "labels-2.json"), JSON.stringify(weekOneSecondPassLabels()))
    await ok(repo, ["label", "labels-2.json", "--actor", "agent:second-pass"])
    const consolidated = await ok(repo, [
      "consolidate",
      ...WINDOW,
      "--actor",
      "agent:copilot",
      "--json",
    ])
    for (const proposal of consolidated.json().proposals)
      await ok(repo, [
        "accept",
        proposal.id,
        "--digest",
        proposal.reviewDigest,
        "--by",
        "github:ana-designer",
      ])
    async function first(args, stdin) {
      const recalled = await ok(
        repo,
        ["recall", "--preview", "--by", "github:ana-designer", "--limit", "1", "--json", ...args],
        { stdin },
      )
      return recalled.json().memories[0].themeKey
    }

    assert.deepEqual(
      [await first(["--task", "each input"]), await first(["--task", "visible field"])],
      ["labels-above-inputs", "visible-form-labels"],
    )
    assert.equal(await first(["--task-file", "-"], "each input"), "labels-above-inputs")
    writeFileSync(path.join(repo, "task.txt"), "visible field")
    assert.equal(await first(["--task-file", "task.txt"]), "visible-form-labels")
    assert.equal((await cli(repo, ["recall", "--task", "x", "--task-file", "task.txt"])).code, 2)
    assert.equal(
      (await cli(repo, ["recall", "--task-file", "-"], { stdin: "x".repeat(70_000) })).code,
      2,
    )
    assert.match(
      (await cli(repo, ["recall", "--task-file", "missing.txt"])).stderr,
      /Cannot read missing\.txt/,
    )
  })

  it("previews learnings other repositories shared from a file", async () => {
    const repo = checkout("shared-file")
    const example = path.join(here, "../contracts/v1/examples/memory-record.accepted.example.json")
    const moved = sealMemory({
      ...JSON.parse(readFileSync(example, "utf8")),
      scope: { repository: "acme/marketing-prototypes" },
    })
    const shared = sealMemory({
      ...moved,
      accepted: { ...moved.accepted, contentDigest: moved.contentDigest },
    })
    writeFileSync(path.join(repo, "shared.json"), JSON.stringify([shared]))
    writeFileSync(path.join(repo, "one.json"), JSON.stringify(shared))
    const preview = ["recall", "--preview", "--by", "github:ana-designer", "--json"]

    const recalled = await ok(repo, [...preview, "--shared-file", "shared.json"])
    assert.deepEqual(
      recalled.json().memories.map((memory) => memory.id),
      [shared.id],
    )
    assert.match(
      (await cli(repo, [...preview, "--shared-file", "one.json"])).stderr,
      /invalid_input.*must be a list/,
    )
    assert.match(
      (await cli(repo, ["recall", "--shared-file", "shared.json"])).stderr,
      /invalid_input.*can only be previewed/,
    )
  })

  it("returns only selected events and their episodes with repeated --event flags", async () => {
    const repo = checkout("selected-observations")
    await learnFromReviews(repo)
    const all = (await ok(repo, ["observations", "--json"])).json()
    const label = all.events.find((event) => event.type === "annotation")
    const comment = all.events.find((event) => event.id === label.parentEventId)
    const selected = (
      await ok(repo, ["observations", "--event", comment.id, "--event", label.id, "--json"])
    ).json()
    assert.deepEqual(
      selected.events,
      all.events.filter((event) => [comment.id, label.id].includes(event.id)),
    )
    assert.deepEqual(
      selected.episodes,
      all.episodes.filter((episode) => episode.id === comment.episodeId),
    )
    assert.ok(JSON.stringify(selected).length < JSON.stringify(all).length)
    assert.deepEqual(
      (await ok(repo, ["observations", "--event", "ev_missingevent1", "--json"])).json(),
      { episodes: [], events: [] },
    )
    assert.deepEqual((await ok(repo, ["observations", "--json"])).json(), all)
    const refused = await cli(repo, ["observations", "--event", "invalid", "--json"])
    assert.equal(refused.code, 1)
    assert.match(refused.stderr, /invalid_input.*eventIds/)
  })

  it("reports reviewer identity revalidation distinctly from damaged or withdrawn evidence", async () => {
    const repo = checkout("identity-notice")
    const { grant, proposal } = await learnFromReviews(repo)
    const log = weekOneLog({
      snapshotId: "33333333-2222-4333-8444-000000000001",
      capturedAt: "2026-10-06T18:00:00.000000Z",
    })
    log.reviewerIdentity = "stable-user-id"
    writeFileSync(path.join(repo, "identity.json"), JSON.stringify(log))
    const imported = await ok(repo, [
      "import",
      "hub-comments",
      "identity.json",
      "--grant",
      grant.id,
    ])
    assert.match(imported.stdout, /Reviewer identity changed or remains unverified/)
    const memories = await ok(repo, ["memories"])
    assert.match(memories.stdout, /needs identity review/)
    assert.doesNotMatch(memories.stdout, /damaged; run verify/)
    const showing = await ok(repo, ["show", proposal.id])
    assert.match(showing.stdout, /reviewer identities need rebuilding and review/)
    const refused = await cli(repo, [
      "accept",
      proposal.id,
      "--digest",
      proposal.reviewDigest,
      "--by",
      "github:ana-designer",
    ])
    assert.equal(refused.code, 1)
    assert.match(refused.stderr, /identity_revalidation_required/)
  })

  it("keeps recall within its exact output budget and refuses one too small for framing", async () => {
    const repo = checkout("recall-budget")
    const { proposal } = await learnFromReviews(repo)
    await ok(repo, [
      "accept",
      proposal.id,
      "--digest",
      proposal.reviewDigest,
      "--by",
      "github:ana-designer",
    ])
    const full = (await ok(repo, ["recall", "--json"])).json()
    assert.ok(full.text.includes(`1. [rule] ${JSON.stringify(proposal.content)}`))
    const exact = await ok(repo, ["recall", "--budget", String(full.text.length)])
    assert.equal(exact.stdout, full.text)
    const shorter = await ok(repo, ["recall", "--budget", String(full.text.length - 1)])
    assert.ok(shorter.stdout.length <= full.text.length - 1)
    assert.match(shorter.stdout, /: 0 of 1/)
    const refused = await cli(repo, ["recall", "--budget", "1"])
    assert.equal(refused.code, 1)
    assert.equal(refused.stdout, "")
    assert.match(refused.stderr, /invalid_input.*budget must be at least/)
  })

  it("shows people a learning that agents can no longer read", async () => {
    const repo = checkout("purpose-reading")
    const { grant, proposal } = await learnFromReviews(repo)
    await ok(repo, [
      "grants",
      "withdraw",
      grant.id,
      "--purpose",
      "instruction",
      "--by",
      "github:ana-designer",
    ])

    const forPeople = (await ok(repo, ["memories", "--json"])).json()
    assert.equal(forPeople[0].withheld, false)
    const forAgents = (await ok(repo, ["memories", "--purpose", "instruction", "--json"])).json()
    assert.equal(forAgents[0].withheld, true)
    const shown = await ok(repo, ["show", proposal.id, "--purpose", "instruction"])
    assert.match(shown.stdout, /Content, evidence, and rationale are withheld/)
  })

  it("rejects usage errors with exit code 2", async () => {
    const repo = checkout("usage")
    assert.equal((await cli(repo, [])).code, 2)
    assert.equal((await cli(repo, ["unknown"])).code, 2)
    assert.equal((await cli(repo, ["import", "hub-comments", "week-1.json"])).code, 2)
    assert.equal((await cli(repo, ["consolidate", "--from", "last tuesday"])).code, 2)
    assert.equal((await cli(repo, ["recall", "--limit", "0"])).code, 2)
    assert.equal((await cli(repo, ["recall", "--preview"])).code, 2)
    assert.equal((await cli(repo, ["status", "--bogus"])).code, 2)
    assert.equal((await cli(repo, ["--help"])).code, 0)
  })

  it("reads a dash-leading decision reason from a file", async () => {
    const repo = checkout("decision-reason-file")
    writeFileSync(path.join(repo, "reason.txt"), "-private repository context\n")

    const result = await cli(repo, [
      "retire",
      "mem_missing01",
      "--by",
      "github:ana-designer",
      "--reason-file",
      "reason.txt",
    ])

    assert.equal(result.code, 1)
    assert.match(result.stderr, /not_found/)
    assert.doesNotMatch(result.stderr, /Run replica-learning --help/)
  })

  it("edits and reinstates a learning using the version shown to the person", async () => {
    const repo = checkout("edit-reinstate-decision")
    const { proposal } = await learnFromReviews(repo)
    writeFileSync(path.join(repo, "title.txt"), "Keep labels visible\n")
    writeFileSync(path.join(repo, "reason.txt"), "Clarify the guidance.\n")
    const accepted = (
      await ok(repo, [
        "accept",
        proposal.id,
        "--digest",
        proposal.reviewDigest,
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    const shown = await ok(repo, ["show", proposal.id])
    const shownDigest = shown.stdout.match(/^Version digest: (sha256:[a-f0-9]{64})$/m)?.[1]
    assert.equal(shownDigest, accepted.digest)
    const edit = [
      "edit",
      proposal.id,
      "--digest",
      shownDigest,
      "--by",
      "github:ana-designer",
      "--title-file",
      "title.txt",
      "--reason-file",
      "reason.txt",
      "--operation-id",
      "11111111-1111-4111-8111-111111111111",
      "--json",
    ]
    const edited = (await ok(repo, edit)).json()
    assert.equal(edited.title, "Keep labels visible")
    assert.equal(edited.accepted.note, "Clarify the guidance.")
    assert.equal((await ok(repo, edit)).json().digest, edited.digest)
    assert.deepEqual(
      (
        await ok(repo, [
          "operation-status",
          proposal.id,
          "--operation-id",
          "11111111-1111-4111-8111-111111111111",
          "--json",
        ])
      ).json(),
      { state: "accepted" },
    )
    const retired = (
      await ok(repo, [
        "retire",
        proposal.id,
        "--by",
        "github:ana-designer",
        "--reason-file",
        "reason.txt",
        "--json",
      ])
    ).json()
    const retiredShown = await ok(repo, ["show", proposal.id])
    const retiredDigest = retiredShown.stdout.match(/^Version digest: (sha256:[a-f0-9]{64})$/m)?.[1]
    assert.equal(retiredDigest, retired.digest)
    const reinstate = [
      "reinstate",
      proposal.id,
      "--digest",
      retiredDigest,
      "--by",
      "github:ana-designer",
      "--reason-file",
      "reason.txt",
      "--operation-id",
      "22222222-2222-4222-8222-222222222222",
      "--json",
    ]
    const restored = (await ok(repo, reinstate)).json()
    assert.equal(restored.state, "accepted")
    assert.equal(restored.title, "Keep labels visible")
    assert.equal((await ok(repo, reinstate)).json().digest, restored.digest)
    assert.deepEqual(
      (
        await ok(repo, [
          "operation-status",
          proposal.id,
          "--operation-id",
          "22222222-2222-4222-8222-222222222222",
          "--json",
        ])
      ).json(),
      { state: "accepted" },
    )
    const history = (await ok(repo, ["show", proposal.id, "--history", "--json"])).json()
    assert.deepEqual(
      history.versions.map((version) => version.state),
      ["proposed", "accepted", "accepted", "retired", "accepted"],
    )
    assert.equal((await ok(repo, ["verify", "--json"])).json().ok, true)
  })

  it(
    "refuses a named pipe as a screenshot without waiting for a writer",
    { skip: process.platform === "win32", timeout: 10_000 },
    async () => {
      const repo = checkout("pipe-screenshot")
      execFileSync("mkfifo", [path.join(repo, "after.png")])
      writeFileSync(
        path.join(repo, "report.json"),
        JSON.stringify({
          reportId: "report-1",
          guidanceIds: ["guidance-1"],
          commitSha: "a".repeat(40),
          used: [{ deliveryId: "delivery-1", after: { file: "after.png" } }],
        }),
      )

      const result = await cli(repo, ["report-usage", "report.json", "--actor", "agent:copilot"])

      assert.match(result.stderr, /after\.png must be a regular file/)
    },
  )

  it("records what an agent used, then deletes the learning with its screenshot", async () => {
    const repo = checkout("usage-and-deletion")
    const { grant, proposal } = await learnFromReviews(repo)
    await ok(repo, [
      "accept",
      proposal.id,
      "--digest",
      proposal.reviewDigest,
      "--by",
      "github:ana-designer",
    ])
    const recalled = (
      await ok(repo, ["recall", "--task", "Build the form", "--session-id", "s-1", "--json"])
    ).json()
    const [memory] = recalled.memories
    writeFileSync(
      path.join(repo, "after.png"),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]),
    )
    writeFileSync(
      path.join(repo, "report.json"),
      JSON.stringify({
        reportId: "report-1",
        guidanceIds: [recalled.guidanceId],
        commitSha: "a".repeat(40),
        used: [
          {
            deliveryId: memory.deliveryId,
            after: {
              file: "after.png",
              route: "/checkout",
              viewport: { width: 1280, height: 800 },
              theme: "light",
              capturedAt: "2026-10-09T12:00:00.000000Z",
            },
          },
        ],
      }),
    )
    mkdirSync(path.join(repo, "reports"))
    writeFileSync(
      path.join(repo, "reports", "outside.json"),
      readFileSync(path.join(repo, "report.json"), "utf8").replace("after.png", "../after.png"),
    )
    const outside = await cli(repo, [
      "report-usage",
      "reports/outside.json",
      "--actor",
      "agent:copilot",
    ])
    assert.match(outside.stderr, /must be a path inside the report's directory/)
    linkSync(path.join(repo, "after.png"), path.join(repo, "reports", "linked.png"))
    writeFileSync(
      path.join(repo, "reports", "linked.json"),
      readFileSync(path.join(repo, "report.json"), "utf8").replace("after.png", "linked.png"),
    )
    const linked = await cli(repo, [
      "report-usage",
      "reports/linked.json",
      "--actor",
      "agent:copilot",
    ])
    assert.match(linked.stderr, /must not be a hard link/)
    rmSync(path.join(repo, "reports", "linked.png"))
    const ungranted = await cli(repo, ["report-usage", "report.json", "--actor", "agent:copilot"])
    assert.match(ungranted.stderr, /Screenshots are not allowed/)
    const screenshots = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "evaluation",
        "--source",
        "agent_screenshots",
        "--basis",
        "A repository administrator allowed screenshot capture and automated review.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    const args = [
      "report-usage",
      "report.json",
      "--actor",
      "agent:copilot",
      "--grant",
      screenshots.id,
      "--json",
    ]
    const bothScreenshotSources = JSON.parse(readFileSync(path.join(repo, "report.json"), "utf8"))
    bothScreenshotSources.used[0].after.data = Buffer.from([1, 2, 3]).toString("base64")
    writeFileSync(
      path.join(repo, "report-both-sources.json"),
      JSON.stringify(bothScreenshotSources),
    )
    const refusedSources = await cli(repo, [
      "report-usage",
      "report-both-sources.json",
      "--actor",
      "agent:copilot",
    ])
    assert.equal(refusedSources.code, 1)
    assert.match(refusedSources.stderr, /names a file or carries data, not both/)
    assert.equal((await ok(repo, args)).json().stored, true)
    assert.equal((await ok(repo, args)).json().stored, false)
    const evidence = path.join(repo, ".replica", "learning", "evidence")
    assert.equal(readdirSync(evidence).filter((name) => name.endsWith(".png")).length, 1)
    const usage = ["usage", "--commit", "a".repeat(40), "--json"]
    const [report] = (await ok(repo, usage)).json().reports
    assert.equal(report.reportId, "report-1")
    assert.equal(report.used[0].memoryId, memory.id)
    assert.equal(report.used[0].version, 2)
    assert.equal(report.used[0].after.route, "/checkout")
    writeFileSync(path.join(repo, "reason.txt"), "The team moved to a new form layout.")
    await ok(
      repo,
      ["retire", memory.id, "--by", "github:ana-designer", "--reason-file", "reason.txt"],
      { clock: CLOCK + 60_000 },
    )
    const [retired] = (await ok(repo, usage)).json().reports
    assert.equal(retired.used[0].version, 2)
    await ok(repo, [
      "grants",
      "withdraw",
      grant.id,
      "--purpose",
      "review",
      "--by",
      "github:ana-designer",
    ])
    const [withdrawn] = (await ok(repo, usage)).json().reports
    assert.equal(withdrawn.used[0].title, null)
    assert.equal(withdrawn.used[0].text, null)

    const deleted = (
      await ok(repo, [
        "delete",
        memory.id,
        "--by",
        "github:ana-designer",
        "--reason",
        "No longer wanted.",
        "--json",
      ])
    ).json()
    assert.equal(deleted.records.screenshots, 1)
    assert.deepEqual(readdirSync(evidence), [])
    assert.deepEqual((await ok(repo, usage)).json().reports, [])
    assert.equal((await ok(repo, ["verify", "--json"])).json().ok, true)
  })

  it("serves guidance to an agent over MCP and records what it used", async () => {
    const repo = checkout("mcp")
    const { proposal } = await learnFromReviews(repo)
    await ok(repo, [
      "accept",
      proposal.id,
      "--digest",
      proposal.reviewDigest,
      "--by",
      "github:ana-designer",
    ])
    await ok(repo, [
      "grants",
      "add",
      "--purpose",
      "instruction",
      "--source",
      "hub_review_comments",
      "--basis",
      "The team agreed to provide review learnings as guidance.",
      "--by",
      "github:ana-designer",
    ])
    const sessionGrant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "review",
        "--source",
        "agent_session",
        "--basis",
        "The team agreed to learn from agent sessions.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    writeFileSync(
      path.join(repo, "after.png"),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]),
    )
    const mcp = await connect(repo, ["--actor", "agent:copilot"])
    const { call } = mcp

    const tools = (await mcp.request("tools/list", {})).tools
    function description(name) {
      return tools.find((tool) => tool.name === name).description
    }
    assert.match(description("report_usage"), /after each commit/)
    assert.match(description("review_learnings"), /only when the person agrees/)
    assert.match(description("submit_session"), /after you finish each request/)
    assert.match(description("get_guidance"), /waitingForReview/)

    const guidance = (await call("get_guidance", { task: "Build the form" })).data
    const [memory] = guidance.learnings
    assert.deepEqual(Object.keys(memory), ["id", "deliveryId"])
    assert.equal(memory.id, proposal.id)
    const [listed] = (await call("list_learnings", {})).data
    assert.ok(guidance.text.includes(proposal.content))
    const fetched = (await call("get_learning", { id: memory.id })).data
    assert.equal(fetched.id, listed.id)
    assert.equal(fetched.state, listed.state)
    assert.equal("title" in listed, false)
    assert.equal("content" in listed, false)
    assert.equal("title" in fetched, false)
    assert.equal("content" in fetched, false)
    assert.equal(JSON.stringify([listed, fetched]).includes(proposal.title), false)
    assert.equal(JSON.stringify([listed, fetched]).includes(proposal.content), false)
    const shot = {
      file: "after.png",
      route: "/checkout",
      viewport: { width: 1280, height: 800 },
      theme: "light",
      capturedAt: "2026-10-09T12:00:00.000000Z",
    }
    const report = {
      reportId: "report-1",
      guidanceIds: [guidance.guidanceId],
      commitSha: "a".repeat(40),
      used: [{ deliveryId: memory.deliveryId, after: shot }],
    }
    assert.match((await call("report_usage", report)).data, /^grant_inactive: /)
    const screenshotGrant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "evaluation",
        "--source",
        "agent_screenshots",
        "--basis",
        "The team agreed to let Copilot see screenshots.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    assert.equal((await call("report_usage", report)).data.stored, true)
    assert.deepEqual(mcp.analyses, [])
    await ok(repo, [
      "grants",
      "add",
      "--purpose",
      "evaluation",
      "--source",
      "agent_session",
      "--basis",
      "The team agreed to evaluate agent use against commit changes.",
      "--by",
      "github:ana-designer",
      "--json",
    ])
    assert.equal((await call("report_usage", report)).data.stored, false)
    assert.deepEqual(mcp.analyses, [
      [
        "--expected-origin",
        "acme/checkout-prototypes",
        "--commit",
        "a".repeat(40),
        "--require-session-evaluation",
        "--wait",
      ],
    ])
    assert.equal(await mcp.close(), 0)

    // A server that names its grants may name screenshot grants too, which don't cover
    // chats. It also analyzes a retried report that it never analyzed itself.
    const named = await connect(repo, [
      "--actor",
      "agent:copilot",
      "--grant",
      sessionGrant.id,
      "--grant",
      screenshotGrant.id,
    ])
    assert.equal((await named.call("report_usage", report)).data.stored, false)
    const conversation = {
      sessionId: "s-1",
      messages: [
        { role: "user", text: "Fix all my notes." },
        { role: "tool", text: "" },
        { role: "agent", text: "Moved the labels." },
      ],
      pickAndPolishNotes: [
        {
          localId: "note-1",
          revision: 1,
          body: "Keep the labels above the fields.",
          requestIds: ["note-1"],
          thread: {
            originalStatus: "open",
            originalAuthor: { login: "jdoe_acme" },
            messages: [
              {
                id: "reply-1",
                role: "author",
                body: "Keep the labels visible.",
                author: { login: "jdoe_acme" },
              },
            ],
          },
          anchor: { kind: "area", route: { pathname: "/checkout", search: "", hash: "" } },
        },
      ],
    }
    assert.equal((await named.call("submit_session", conversation)).error, undefined)
    const stored = (await ok(repo, ["observations", "--purpose", "review", "--json"])).json()
    assert.ok(
      stored.events.some((event) => event.payload?.text === "Keep the labels above the fields."),
    )
    assert.ok(
      stored.events.some(
        (event) =>
          event.payload?.text === "Keep the labels visible." &&
          event.actor.id === "github:jdoe_acme",
      ),
    )
    const later = {
      ...report,
      reportId: "report-2",
      used: report.used.map(({ deliveryId }) => ({ deliveryId })),
    }
    assert.equal((await named.call("report_usage", later)).data.stored, true)
    assert.equal((await named.call("report_usage", later)).data.stored, false)
    await ok(repo, [
      "grants",
      "withdraw",
      screenshotGrant.id,
      "--purpose",
      "evaluation",
      "--by",
      "github:ana-designer",
    ])
    const laterWithScreenshot = { ...report, reportId: "report-3" }
    assert.match((await named.call("report_usage", laterWithScreenshot)).data, /^grant_inactive: /)
    await ok(repo, [
      "grants",
      "withdraw",
      sessionGrant.id,
      "--purpose",
      "review",
      "--by",
      "github:ana-designer",
    ])
    assert.match((await named.call("submit_session", conversation)).data, /^grant_inactive: /)

    assert.equal(await named.close(), 0)
    // The queued analysis receives only named grants and rechecks them before sending.
    assert.deepEqual(named.analyses, [
      [
        "--grant",
        sessionGrant.id,
        "--grant",
        screenshotGrant.id,
        "--expected-origin",
        "acme/checkout-prototypes",
        "--wait",
      ],
    ])
    const evidence = path.join(repo, ".replica", "learning", "evidence")
    assert.equal(readdirSync(evidence).filter((name) => name.endsWith(".png")).length, 1)
  })

  it("refuses MCP guidance after the checkout origin changes", async () => {
    const repo = checkout("mcp-origin-change")
    const { proposal } = await learnFromReviews(repo)
    await ok(repo, [
      "accept",
      proposal.id,
      "--digest",
      proposal.reviewDigest,
      "--by",
      "github:ana-designer",
    ])
    const mcp = await connect(repo, ["--actor", "agent:copilot"])
    try {
      execFileSync("git", [
        "-C",
        repo,
        "remote",
        "set-url",
        "origin",
        "https://github.com/acme/another-prototype.git",
      ])
      const guidance = await mcp.call("get_guidance", { task: "Build the form" })

      assert.equal(guidance.error, true)
      assert.match(guidance.data, /^conflict: The data changed during this operation\./)
      assert.equal(JSON.stringify(guidance).includes(proposal.content), false)
    } finally {
      assert.equal(await mcp.close(), 0)
    }
  })

  it("refuses GitHub-scoped calls when the origin host changes", async () => {
    const repo = checkout("mcp-origin-host-change")
    const { proposal } = await learnFromReviews(repo)
    await ok(repo, [
      "accept",
      proposal.id,
      "--digest",
      proposal.reviewDigest,
      "--by",
      "github:ana-designer",
    ])
    const mcp = await connect(repo, ["--actor", "agent:copilot"])
    try {
      execFileSync("git", [
        "-C",
        repo,
        "remote",
        "set-url",
        "origin",
        "https://example.com/acme/checkout-prototypes.git",
      ])
      const guidance = await mcp.call("get_guidance", { task: "Build the form" })
      assert.equal(guidance.error, true)
      assert.equal(JSON.stringify(guidance).includes(proposal.content), false)
      const guarded = await cli(repo, [
        "recall",
        "--task",
        "Build the form",
        "--expected-origin",
        "acme/checkout-prototypes",
      ])
      assert.notEqual(guarded.code, 0)
      assert.equal(guarded.stdout.includes(proposal.content), false)
    } finally {
      assert.equal(await mcp.close(), 0)
    }
  })

  it("limits MCP guidance and analysis to the named grants", async () => {
    const repo = checkout("mcp-grant-allowlist")
    const { grant: hubGrant, proposal } = await learnFromReviews(repo)
    await ok(repo, [
      "accept",
      proposal.id,
      "--digest",
      proposal.reviewDigest,
      "--by",
      "github:ana-designer",
    ])
    const sessionGrant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "review",
        "--source",
        "agent_session",
        "--basis",
        "The team agreed to learn from agent sessions.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    const mcp = await connect(repo, ["--actor", "agent:copilot", "--grant", sessionGrant.id])
    try {
      const guidance = await mcp.call("get_guidance", { task: "Build the form" })
      assert.equal(guidance.error, undefined)
      assert.equal(JSON.stringify(guidance.data).includes(proposal.content), false)
      const submitted = await mcp.call("submit_session", {
        sessionId: "grant-allowlist-session",
        messages: [{ role: "user", text: "Keep the labels visible." }],
      })
      assert.equal(submitted.error, undefined)
      assert.deepEqual(mcp.analyses[0].slice(0, 2), ["--grant", sessionGrant.id])
      assert.equal(mcp.analyses[0].includes(hubGrant.id), false)
    } finally {
      assert.equal(await mcp.close(), 0)
    }
  })

  it("withholds unaccepted learning text from MCP list and get results", async () => {
    const repo = checkout("mcp-withheld-learning")
    const { proposal } = await learnFromReviews(repo)
    const mcp = await connect(repo, ["--actor", "agent:copilot"])
    try {
      const listed = await mcp.call("list_learnings")
      const details = await mcp.call("get_learning", { id: proposal.id })
      const item = listed.data.find(({ id }) => id === proposal.id)

      assert.equal(listed.error, undefined)
      assert.equal(details.error, undefined)
      assert.equal(item.withheld, true)
      assert.equal(details.data.withheld, true)
      assert.equal("content" in details.data, false)
      assert.equal(JSON.stringify([listed.data, details.data]).includes(proposal.content), false)
      assert.match(details.data.decide.accept, /accept .*--digest .*--by github:YOUR_LOGIN/)
      assert.match(details.data.decide.reject, /reject .*--digest .*--by github:YOUR_LOGIN/)
      assert.match(details.data.decide.accept, /--expected-origin acme\/checkout-prototypes/)
    } finally {
      assert.equal(await mcp.close(), 0)
    }
  })

  it("offers review commands when MCP elicitation is unavailable", async () => {
    const repo = checkout("mcp-review-no-elicitation")
    const { grant, proposal } = await learnFromReviews(repo)
    const mcp = await connect(repo, ["--actor", "agent:copilot", "--grant", grant.id])
    try {
      const review = await mcp.call("review_learnings")
      const pending = review.data.proposals.find(({ id }) => id === proposal.id)

      assert.equal(review.error, undefined)
      assert.equal(review.data.formAvailable, false)
      assert.match(pending.accept, /accept .*--digest .*--by github:YOUR_LOGIN/)
      assert.match(pending.reject, /reject .*--digest .*--by github:YOUR_LOGIN/)
      const details = await mcp.call("get_learning", { id: proposal.id })
      for (const command of [
        pending.inspect,
        pending.accept,
        pending.reject,
        details.data.decide.accept,
        details.data.decide.reject,
      ])
        assert.ok(command.includes(`--grant ${grant.id}`))
    } finally {
      assert.equal(await mcp.close(), 0)
    }
  })

  it("uses commands instead of forms for URL-only elicitation clients", async () => {
    const repo = checkout("mcp-url-only")
    await learnFromReviews(repo)
    const mcp = await connect(repo, ["--actor", "agent:copilot"], {
      capabilities: { elicitation: { url: {} } },
      formAnswers: [],
    })
    try {
      const review = await mcp.call("review_learnings")
      assert.equal(review.data.formAvailable, false)
      assert.ok(review.data.proposals.length)
      const submission = await mcp.call("submit_session", {
        sessionId: "url-only",
        messages: [{ role: "user", text: "Keep labels visible." }],
      })
      assert.equal(submission.error, true)
      assert.match(submission.data, /grants add/)
      assert.equal(mcp.forms.length, 0)
    } finally {
      assert.equal(await mcp.close(), 0)
    }
  })

  async function acceptedWithUpdates(repo) {
    const { grant, proposal } = await learnFromReviews(repo)
    await ok(repo, [
      "accept",
      proposal.id,
      "--digest",
      proposal.reviewDigest,
      "--by",
      "github:ana-designer",
    ])
    const environment = await resolveEnvironment({ cwd: repo, env: {} })
    const { store } = await openLearningStore(environment, { clock: () => CLOCK })
    let update
    let laterUpdate
    try {
      const context = {
        scope: environment.scope,
        sourceRepository: environment.sourceRepository,
        principal: { kind: "agent", id: "agent:copilot" },
      }
      const recalled = await store.recall(context)
      const commitSha = "f".repeat(40)
      await store.reportUsage(context, {
        reportId: "review-update-commands",
        guidanceIds: [recalled.guidanceId],
        commitSha,
        used: [{ deliveryId: recalled.memories[0].deliveryId }],
      })
      const [used] = (await store.usageForCommit(context, { commitSha }))[0].used
      const score = await store.recordScore(context, {
        usedLearningId: used.id,
        operationId: "11111111-1111-4111-8111-111111111111",
        efficiency: 2,
        followed: "followed",
        reasoning: "The label was still hard to find.",
        issue: "Labels need a clearer position.",
        inputs: ["build_diff"],
        route: { kind: "fusion", fusionTier: "max" },
      })
      const secondScore = await store.recordScore(context, {
        usedLearningId: used.id,
        operationId: "22222222-2222-4222-8222-222222222222",
        efficiency: 2,
        followed: "followed",
        reasoning: "The field label was still hard to find.",
        issue: "Labels need a clearer position.",
        inputs: ["build_diff"],
        route: { kind: "fusion", fusionTier: "max" },
      })
      const { record } = await store.getMemory(context, proposal.id)
      update = await store.proposeUpdate(context, {
        memoryId: proposal.id,
        versionDigest: record.digest,
        issueKey: "label-position",
        issue: "Labels need a clearer position.",
        content: "Put a visible label above every field.",
        reasoning: "Naming the position removes the guess.",
        support: [score.id, secondScore.id],
        route: { kind: "fusion", fusionTier: "max" },
      })
      laterUpdate = await store.proposeUpdate(context, {
        memoryId: proposal.id,
        versionDigest: record.digest,
        issueKey: "label-visibility",
        issue: "Labels need to remain visible.",
        content: "Keep field labels visible at all times.",
        reasoning: "Labels should not disappear.",
        support: [score.id, secondScore.id],
        route: { kind: "fusion", fusionTier: "max" },
      })
    } finally {
      await store.close()
    }
    return { grant, proposal, update, laterUpdate }
  }

  it("reviews an update in the pinned Solo store and recovers only its own dismissal", async () => {
    const repo = realpathSync(checkout("solo-update-recovery"))
    const { proposal, update, laterUpdate } = await acceptedWithUpdates(repo)
    const directory = path.join(repo, ".replica", "learning")
    const { repositoryScope, storeKey } = (
      await ok(repo, ["inspect-solo-store", "--dir", directory, "--json"])
    ).json()
    const store = [
      "--dir",
      directory,
      "--repository",
      repositoryScope,
      "--solo-store",
      storeKey,
      "--json",
    ]
    const operationId = randomUUID()
    assert.equal((await ok(repo, ["outcomes", proposal.id, ...store])).json().outcomes.length, 2)
    assert.equal((await ok(repo, ["updates", proposal.id, ...store])).json().updates.length, 2)
    await ok(repo, [
      "dismiss-update",
      update.proposal.id,
      "--by",
      "github:ana-designer",
      "--reason",
      "Keep it.",
      "--operation-id",
      operationId,
      ...store,
    ])
    const configPath = path.join(directory, "config.json")
    const config = JSON.parse(readFileSync(configPath, "utf8"))
    writeFileSync(configPath, JSON.stringify({ ...config, localRepository: { id: randomUUID() } }))
    assert.match(
      (await cli(repo, ["updates", proposal.id, ...store])).stderr,
      /repository_scope_unavailable/,
    )
    async function receipt(id, operation) {
      return (
        await ok(repo, [
          "operation-status",
          proposal.id,
          "--operation-id",
          operation,
          "--dismissal",
          id,
          ...store,
        ])
      ).json()
    }
    assert.deepEqual(await receipt(update.proposal.id, operationId), { state: "dismissed" })
    assert.deepEqual(await receipt(laterUpdate.proposal.id, operationId), { state: null })
    assert.deepEqual(await receipt(update.proposal.id, randomUUID()), { state: null })
  })

  it("offers update commands when MCP elicitation is unavailable", async () => {
    const repo = checkout("mcp-update-review-no-elicitation")
    const { grant, proposal, update, laterUpdate } = await acceptedWithUpdates(repo)

    const mcp = await connect(repo, ["--actor", "agent:copilot", "--grant", grant.id])
    try {
      const review = await mcp.call("review_learnings")
      const pending = review.data.updates.find(({ id }) => id === update.proposal.id)

      assert.equal(review.error, undefined)
      assert.equal(review.data.formAvailable, false)
      assert.match(pending.inspect, new RegExp(`updates ${proposal.id} .*--json`))
      assert.match(pending.apply, new RegExp(`apply-update ${update.proposal.id}`))
      assert.match(
        pending.apply,
        new RegExp(`--operation-id ${applyOperationId(update.proposal.id)}`),
      )
      assert.match(pending.dismiss, new RegExp(`dismiss-update ${update.proposal.id}`))
      assert.match(pending.dismiss, /--reason REASON/)
      for (const command of [pending.inspect, pending.apply, pending.dismiss])
        assert.ok(command.includes(`--grant ${grant.id}`))
      assert.doesNotMatch(review.data.note, /OPERATION_ID/)
    } finally {
      assert.equal(await mcp.close(), 0)
    }
    const forms = await connect(repo, ["--actor", "agent:copilot"], {
      formAnswers: [
        { action: "accept", content: { decision: "apply" } },
        { action: "accept", content: { login: "ana-designer", reason: "Apply it." } },
        { action: "accept", content: { decision: "dismiss" } },
        { action: "accept", content: { login: "ana-designer", reason: "Keep it." } },
      ],
    })
    try {
      const review = await forms.call("review_learnings")
      assert.equal(review.error, undefined, review.data)
      assert.equal(review.data.applied, 1)
      assert.equal(review.data.waitingForReview, 0)
      const { updates } = (await ok(repo, ["updates", proposal.id, "--json"])).json()
      assert.equal(updates.find(({ id }) => id === update.proposal.id).state, "applied")
      assert.equal(updates.find(({ id }) => id === laterUpdate.proposal.id).state, "stale")
    } finally {
      assert.equal(await forms.close(), 0)
    }
  })

  it("rejects MCP when the configured provider is in-memory", async () => {
    const repo = checkout("mcp-in-memory")
    const configFile = path.join(repo, ".replica", "learning", "config.json")
    const config = JSON.parse(readFileSync(configFile, "utf8"))
    writeFileSync(configFile, JSON.stringify({ ...config, memory: { provider: "in-memory" } }))

    await assert.rejects(connect(repo, ["--actor", "agent:copilot"]), /in-memory provider/i)
  })

  it("imports every note in a batch larger than 200 through MCP", async () => {
    const repo = checkout("mcp-many-notes")
    const grant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "review",
        "--source",
        "agent_session",
        "--basis",
        "The team agreed to learn from agent sessions.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    const mcp = await connect(repo, ["--actor", "agent:copilot", "--grant", grant.id])
    const notes = Array.from({ length: 201 }, (_, index) => {
      const localId = `fix-all-note-${index}`
      return {
        localId,
        revision: 1,
        body: `Keep feedback note ${index}.`,
        requestIds: [localId],
        thread: { originalStatus: "open", messages: [] },
        anchor: { kind: "area", route: { pathname: "/checkout", search: "", hash: "" } },
      }
    })
    try {
      const submitted = await mcp.call("submit_session", {
        sessionId: "fix-all-session",
        messages: [{ role: "user", text: "Fix all selected notes." }],
        pickAndPolishNotes: notes,
      })
      assert.equal(submitted.error, undefined)
      const observations = (
        await ok(repo, ["observations", "--purpose", "review", "--json"])
      ).json()
      const texts = observations.events
        .map((event) => event.payload?.text)
        .filter((text) => /^Keep feedback note \d+\.$/.test(text ?? ""))

      assert.equal(texts.length, 201)
      assert.equal(new Set(texts).size, 201)
    } finally {
      assert.equal(await mcp.close(), 0)
    }
  })

  it("keeps incoming offsets when splitting a long note thread across submissions", async () => {
    const repo = checkout("mcp-long-note-thread")
    const grant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "review",
        "--source",
        "agent_session",
        "--basis",
        "The team agreed to learn from agent sessions.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    const mcp = await connect(repo, ["--manual", "--actor", "agent:copilot", "--grant", grant.id])
    const replies = Array.from({ length: 201 }, (_, index) => ({
      id: `reply-${index}`,
      role: "author",
      body: `Reply ${index}`,
    }))
    const conversation = {
      sessionId: "long-note",
      messages: [{ role: "user", text: "Review this note." }],
      pickAndPolishNotes: [
        {
          localId: "note-1",
          body: "Original note",
          thread: { messageOffset: 5000, messages: replies },
        },
      ],
    }
    try {
      const first = await mcp.call("submit_session", conversation)
      assert.equal(first.error, undefined, first.data)
      const before = (await ok(repo, ["observations", "--purpose", "review", "--json"])).json()
      const repeated = await mcp.call("submit_session", {
        ...conversation,
        pickAndPolishNotes: [
          {
            ...conversation.pickAndPolishNotes[0],
            thread: {
              messages: [...replies, { id: "reply-201", role: "author", body: "Reply 201" }],
            },
          },
        ],
      })
      assert.equal(repeated.error, undefined, repeated.data)
      const after = (await ok(repo, ["observations", "--purpose", "review", "--json"])).json()
      const note = after.episodes.find(
        (episode) => episode.provenance.method === "import:pick_and_polish",
      )
      const events = after.events.filter((event) => event.episodeId === note.id)
      assert.deepEqual(
        events.map((event) => event.payload.text),
        ["Original note", ...Array.from({ length: 202 }, (_, index) => `Reply ${index}`)],
      )
      assert.deepEqual(
        events
          .filter((event) => /^Reply (0|199|200)$/.test(event.payload?.text ?? ""))
          .map((event) => [event.payload.text, event.payload.sequence]),
        [
          ["Reply 0", 5001],
          ["Reply 199", 5200],
          ["Reply 200", 5201],
        ],
      )
      assert.ok(after.events.some((event) => event.payload.text === "Review this note."))
      for (const event of before.events)
        assert.deepEqual(
          after.events.find((later) => later.id === event.id),
          event,
        )
    } finally {
      assert.equal(await mcp.close(), 0)
    }
  })

  it("keeps message positions when a session grows past 5000 messages", async () => {
    const repo = checkout("mcp-long-session")
    const grant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "review",
        "--source",
        "agent_session",
        "--basis",
        "The team agreed to learn from agent sessions.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    const mcp = await connect(repo, ["--manual", "--actor", "agent:copilot", "--grant", grant.id])
    const messages = Array.from({ length: 5001 }, () => ({ role: "tool", text: "" }))
    messages[0] = { role: "user", text: "First feedback" }
    messages[4999] = { role: "agent", text: "Before the boundary" }
    messages[5000] = { role: "user", text: "After the boundary" }
    try {
      const first = await mcp.call("submit_session", { sessionId: "long-session", messages })
      assert.equal(first.error, undefined, first.data)
      const before = (await ok(repo, ["observations", "--purpose", "review", "--json"])).json()
      const repeated = await mcp.call("submit_session", {
        sessionId: "long-session",
        messages: [...messages, { role: "agent", text: "New response" }],
      })
      assert.equal(repeated.error, undefined, repeated.data)
      const after = (await ok(repo, ["observations", "--purpose", "review", "--json"])).json()
      assert.deepEqual(
        after.events.map((event) => [event.payload.text, event.payload.sequence]),
        [
          ["First feedback", 1],
          ["Before the boundary", 5000],
          ["After the boundary", 5001],
          ["New response", 5002],
        ],
      )
      for (const event of before.events)
        assert.deepEqual(
          after.events.find((later) => later.id === event.id),
          event,
        )
    } finally {
      assert.equal(await mcp.close(), 0)
    }
  })

  it("queues committed chunks when a later chunk fails", async () => {
    const repo = checkout("mcp-partial-session")
    const grant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "review",
        "--source",
        "agent_session",
        "--basis",
        "Allow chat learning.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    const mcp = await connect(repo, ["--actor", "agent:copilot", "--grant", grant.id])
    try {
      await mcp.call("submit_session", {
        sessionId: "earlier",
        messages: [{ role: "user", text: "Earlier feedback" }],
      })
      assert.equal(mcp.analyses.length, 1)
      const messages = Array.from({ length: 5001 }, () => ({ role: "tool", text: "" }))
      messages[0] = { role: "user", text: "Saved before failure" }
      messages[5000] = { role: "user", text: "Second chunk" }
      const result = await mcp.call("submit_session", {
        sessionId: "partial",
        messages,
        pickAndPolishNotes: [{ localId: "invalid note id", body: "Invalid note" }],
      })
      assert.equal(result.error, true)
      const observations = (
        await ok(repo, ["observations", "--purpose", "review", "--json"])
      ).json()
      assert.ok(observations.events.some((event) => event.payload?.text === "Saved before failure"))
      assert.equal(mcp.analyses.length, 2)
    } finally {
      assert.equal(await mcp.close(), 0)
    }
  })

  it("keeps positions and identities when retrying session segments", async () => {
    const repo = checkout("mcp-session-segments")
    const grant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "review",
        "--source",
        "agent_session",
        "--basis",
        "The team agreed to learn from agent sessions.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    const mcp = await connect(repo, ["--manual", "--actor", "agent:copilot", "--grant", grant.id])
    const firstMessages = Array.from({ length: 5000 }, () => ({ role: "tool", text: "" }))
    firstMessages[0] = { role: "user", text: "First feedback" }
    firstMessages[4999] = { role: "agent", text: "Before the boundary" }
    const segments = [
      { sessionId: "segmented-session", messageOffset: 0, messages: firstMessages },
      {
        sessionId: "segmented-session",
        messageOffset: 5000,
        messages: [
          { role: "user", text: "After the boundary" },
          { role: "agent", text: "Latest response" },
        ],
      },
    ]
    try {
      for (const segment of segments) {
        const result = await mcp.call("submit_session", segment)
        assert.equal(result.error, undefined, result.data)
      }
      const before = (await ok(repo, ["observations", "--purpose", "review", "--json"])).json()
      assert.deepEqual(
        before.events.map((event) => [event.payload.text, event.payload.sequence]),
        [
          ["First feedback", 1],
          ["Before the boundary", 5000],
          ["After the boundary", 5001],
          ["Latest response", 5002],
        ],
      )
      for (const segment of segments) {
        const retried = await mcp.call("submit_session", segment)
        assert.equal(retried.error, undefined, retried.data)
        assert.equal(retried.data.addedEvents, 0)
      }
      const after = (await ok(repo, ["observations", "--purpose", "review", "--json"])).json()
      assert.deepEqual(after.events, before.events)
    } finally {
      assert.equal(await mcp.close(), 0)
    }
  })

  it("retries a report's analysis after failure but deduplicates active and successful runs", async () => {
    const repo = checkout("mcp-analysis-retry")
    const { proposal } = await learnFromReviews(repo)
    await ok(repo, [
      "accept",
      proposal.id,
      "--digest",
      proposal.reviewDigest,
      "--by",
      "github:ana-designer",
    ])
    await ok(repo, [
      "grants",
      "add",
      "--purpose",
      "evaluation",
      "--source",
      "agent_session",
      "--basis",
      "The team agreed to evaluate commit changes using agent sessions.",
      "--by",
      "github:ana-designer",
    ])
    const analyses = []
    const mcp = await connect(repo, ["--actor", "agent:copilot"], {
      startAnalysis: ({ args }) => {
        const listeners = new Map()
        const launcher = {
          once(event, listener) {
            listeners.set(event, listener)
            return this
          },
        }
        analyses.push({
          args,
          close(code, signal) {
            listeners.get("close")?.(code, signal)
          },
        })
        return launcher
      },
    })
    const guidance = (await mcp.call("get_guidance", { task: "Build the form" })).data
    const report = {
      reportId: "retry-analysis",
      guidanceIds: [guidance.guidanceId],
      commitSha: "b".repeat(40),
      used: guidance.learnings.map(({ deliveryId }) => ({ deliveryId })),
    }

    assert.equal((await mcp.call("report_usage", report)).data.stored, true)
    assert.equal(analyses.length, 1)
    assert.equal((await mcp.call("report_usage", report)).data.stored, false)
    assert.equal(analyses.length, 1)

    analyses[0].close(1)
    await setTimeout(0)
    assert.equal((await mcp.call("report_usage", report)).data.stored, false)
    assert.equal(analyses.length, 2)
    assert.equal((await mcp.call("report_usage", report)).data.stored, false)
    assert.equal(analyses.length, 2)

    analyses[1].close(0)
    await setTimeout(0)
    assert.equal((await mcp.call("report_usage", report)).data.stored, false)
    assert.equal(analyses.length, 2)
    assert.deepEqual(
      analyses.map(({ args }) => args),
      [
        [
          "--expected-origin",
          "acme/checkout-prototypes",
          "--commit",
          "b".repeat(40),
          "--require-session-evaluation",
          "--wait",
        ],
        [
          "--expected-origin",
          "acme/checkout-prototypes",
          "--commit",
          "b".repeat(40),
          "--require-session-evaluation",
          "--wait",
        ],
      ],
    )
    assert.equal(await mcp.close(), 0)
  })

  it("does not offer screenshots when the provider cannot store them", async () => {
    const repo = checkout("mcp-screenshot-storage")
    mkdirSync(path.join(repo, "providers"))
    copyFileSync(
      path.join(here, "fixtures", "json-file-provider.mjs"),
      path.join(repo, "providers", "json-file-provider.mjs"),
    )
    const config = path.join(repo, ".replica", "learning", "config.json")
    writeFileSync(
      config,
      JSON.stringify({
        ...JSON.parse(readFileSync(config, "utf8")),
        memory: { provider: { module: "./providers/json-file-provider.mjs" } },
      }),
    )
    await ok(repo, ["migrate-scope", "--offline", "--empty"])
    await ok(repo, [
      "grants",
      "add",
      "--purpose",
      "evaluation",
      "--source",
      "agent_screenshots",
      "--basis",
      "Allow screenshots.",
      "--by",
      "github:ana-designer",
    ])
    const mcp = await connect(repo, ["--actor", "agent:copilot"])
    try {
      const guidance = await mcp.call("get_guidance", { task: "Build the form" })
      assert.equal(guidance.error, undefined, guidance.data)
      assert.equal(guidance.data.screenshotsAllowed, false)
    } finally {
      assert.equal(await mcp.close(), 0)
    }
  })

  it("does not offer screenshots when a hosted store leaves them to a host", async (t) => {
    const repo = mkdtempSync(path.join(tmpdir(), "replica-learning-hosted-"))
    t.after(() => rmSync(repo, { recursive: true, force: true }))
    const store = ["--dir", "stores/42", "--repository", "github.com/repositories/123456"]
    await ok(repo, [
      "grants",
      "add",
      "--purpose",
      "evaluation",
      "--source",
      "agent_screenshots",
      "--basis",
      "Allow screenshots.",
      "--by",
      "github:ana-designer",
      ...store,
    ])
    const mcp = await connect(repo, ["--actor", "agent:copilot", ...store])
    try {
      const guidance = await mcp.call("get_guidance", { task: "Build the form" })
      assert.equal(guidance.error, undefined, guidance.data)
      assert.equal(guidance.data.screenshotsAllowed, false)
    } finally {
      assert.equal(await mcp.close(), 0)
    }
  })

  it("uses the screenshot grant that covers the image date and current capture permission", async () => {
    const repo = checkout("mcp-screenshot-grant-ranges")
    const { proposal } = await learnFromReviews(repo)
    await ok(repo, [
      "accept",
      proposal.id,
      "--digest",
      proposal.reviewDigest,
      "--by",
      "github:ana-designer",
    ])
    const future = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "evaluation",
        "--source",
        "agent_screenshots",
        "--evidence-from",
        "2026-10-10T00:00:00Z",
        "--basis",
        "Screenshots taken on October 10 or later may be analyzed.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    const mcp = await connect(repo, ["--actor", "agent:copilot"])

    const futureOnly = (await mcp.call("get_guidance", { task: "Build the form" })).data
    assert.equal(futureOnly.screenshotsAllowed, false)

    const current = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "evaluation",
        "--source",
        "agent_screenshots",
        "--evidence-until",
        "2026-10-10T00:00:00Z",
        "--basis",
        "Screenshots taken before October 10 may be analyzed.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    const guidance = (await mcp.call("get_guidance", { task: "Build the form" })).data
    assert.equal(guidance.screenshotsAllowed, true)
    const screenshot = {
      data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64"),
      route: "/checkout",
      viewport: { width: 1280, height: 800 },
      theme: "light",
      capturedAt: "2026-10-11T12:00:00.000000Z",
    }
    const report = await mcp.call("report_usage", {
      reportId: "screenshot-range",
      guidanceIds: [guidance.guidanceId],
      commitSha: "d".repeat(40),
      used: [{ deliveryId: guidance.learnings[0].deliveryId, after: screenshot }],
    })

    assert.equal(report.data.stored, true, report.data)
    const [stored] = (await ok(repo, ["usage", "--commit", "d".repeat(40), "--json"])).json()
      .reports
    assert.equal(stored.used[0].after.consentGrantId, future.id)
    assert.notEqual(stored.used[0].after.consentGrantId, current.id)
    assert.equal(await mcp.close(), 0)
  })

  it("retries chat analysis when resubmitting a session that added no new messages", async () => {
    const repo = checkout("mcp-chat-analysis-retry")
    await ok(repo, [
      "grants",
      "add",
      "--purpose",
      "review",
      "--source",
      "agent_session",
      "--basis",
      "The team agreed to learn from agent sessions.",
      "--by",
      "github:ana-designer",
      "--json",
    ])
    let starts = 0
    const analyses = []
    const mcp = await connect(repo, ["--actor", "agent:copilot"], {
      startAnalysis: ({ args }) => {
        starts++
        if (starts === 1) return undefined
        const listeners = new Map()
        const launcher = {
          once(event, listener) {
            listeners.set(event, listener)
            return this
          },
        }
        analyses.push({
          args,
          close(code) {
            listeners.get("close")?.(code)
          },
        })
        return launcher
      },
    })
    const conversation = {
      sessionId: "chat-retry",
      messages: [{ role: "user", text: "Keep the labels visible." }],
    }

    assert.equal((await mcp.call("submit_session", conversation)).error, undefined)
    assert.equal(starts, 1)
    assert.equal((await mcp.call("submit_session", conversation)).error, undefined)
    assert.equal(starts, 2)
    assert.deepEqual(
      analyses.map(({ args }) => args),
      [["--expected-origin", "acme/checkout-prototypes", "--wait"]],
    )
    analyses[0].close(0)
    await setTimeout(0)
    assert.equal((await mcp.call("submit_session", conversation)).error, undefined)
    assert.equal(starts, 2)
    assert.equal(await mcp.close(), 0)
  })

  it("starts another bounded chat analysis when work remains", async () => {
    const repo = checkout("mcp-chat-analysis-follow-up")
    await ok(repo, [
      "grants",
      "add",
      "--purpose",
      "review",
      "--source",
      "agent_session",
      "--basis",
      "The team agreed to learn from agent sessions.",
      "--by",
      "github:ana-designer",
      "--json",
    ])
    const analyses = []
    const mcp = await connect(repo, ["--actor", "agent:copilot"], {
      startAnalysis: ({ args }) => {
        const listeners = new Map()
        const launcher = {
          once(event, listener) {
            listeners.set(event, listener)
            return this
          },
        }
        analyses.push({
          args,
          close(code) {
            listeners.get("close")?.(code)
          },
        })
        return launcher
      },
    })
    const conversation = {
      sessionId: "chat-follow-up",
      messages: [{ role: "user", text: "Keep the labels visible." }],
    }

    assert.equal((await mcp.call("submit_session", conversation)).error, undefined)
    analyses[0].close(ANALYSIS_MORE_WORK_EXIT_CODE)
    await setTimeout(0)
    assert.deepEqual(
      analyses.map(({ args }) => args),
      [
        ["--expected-origin", "acme/checkout-prototypes", "--wait"],
        ["--expected-origin", "acme/checkout-prototypes", "--wait"],
      ],
    )
    analyses[1].close(0)
    await setTimeout(0)
    assert.equal((await mcp.call("submit_session", conversation)).error, undefined)
    assert.equal(analyses.length, 2)
    assert.equal(await mcp.close(), 0)
  })

  it("retries when a waiting analysis is deferred but the queued analysis fails", async () => {
    const repo = checkout("mcp-analysis-waiting-retry")
    const { proposal } = await learnFromReviews(repo)
    await ok(repo, [
      "accept",
      proposal.id,
      "--digest",
      proposal.reviewDigest,
      "--by",
      "github:ana-designer",
    ])
    await ok(repo, [
      "grants",
      "add",
      "--purpose",
      "evaluation",
      "--source",
      "agent_session",
      "--basis",
      "The team agreed to evaluate commit changes using agent sessions.",
      "--by",
      "github:ana-designer",
    ])
    const analyses = []
    const mcp = await connect(repo, ["--actor", "agent:copilot"], {
      startAnalysis: ({ args }) => {
        const listeners = new Map()
        const launcher = {
          once(event, listener) {
            listeners.set(event, listener)
            return this
          },
        }
        analyses.push({
          args,
          close(code, signal) {
            listeners.get("close")?.(code, signal)
          },
        })
        return launcher
      },
    })
    const guidance = (await mcp.call("get_guidance", { task: "Build the form" })).data
    const report = {
      reportId: "waiting-analysis",
      guidanceIds: [guidance.guidanceId],
      commitSha: "c".repeat(40),
      used: guidance.learnings.map(({ deliveryId }) => ({ deliveryId })),
    }

    assert.equal((await mcp.call("report_usage", report)).data.stored, true)
    const queuedReport = { ...report, reportId: "waiting-analysis-queued" }
    assert.equal((await mcp.call("report_usage", queuedReport)).data.stored, true)
    assert.equal(analyses.length, 2)

    analyses[1].close(ANALYSIS_DEFERRED_EXIT_CODE)
    await setTimeout(0)
    analyses[0].close(1)
    await setTimeout(0)
    assert.equal((await mcp.call("report_usage", queuedReport)).data.stored, false)
    assert.equal(analyses.length, 3)
    assert.deepEqual(
      analyses.map(({ args }) => args),
      [
        [
          "--expected-origin",
          "acme/checkout-prototypes",
          "--commit",
          "c".repeat(40),
          "--require-session-evaluation",
          "--wait",
        ],
        [
          "--expected-origin",
          "acme/checkout-prototypes",
          "--commit",
          "c".repeat(40),
          "--require-session-evaluation",
          "--wait",
        ],
        [
          "--expected-origin",
          "acme/checkout-prototypes",
          "--commit",
          "c".repeat(40),
          "--require-session-evaluation",
          "--wait",
        ],
      ],
    )
    assert.equal(await mcp.close(), 0)
  })

  it("refuses MCP writes when a learning store file is already tracked", async () => {
    const repo = checkout("mcp-tracked-store")
    const grant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "review",
        "--source",
        "agent_session",
        "--basis",
        "The team agreed to learn from agent sessions.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    const grantsFile = ".replica/learning/learning.sqlite"
    execFileSync("git", ["-C", repo, "add", "-f", grantsFile])
    const before = readdirSync(path.join(repo, ".replica", "learning")).sort()
    const mcp = await connect(repo, ["--actor", "agent:copilot", "--grant", grant.id])
    const conversation = { sessionId: "s-1", messages: [{ role: "user", text: "Keep it local." }] }
    const submitted = await mcp.call("submit_session", conversation)
    const report = await mcp.call("report_usage", {
      reportId: "report-tracked",
      guidanceIds: ["guidance_missing"],
      commitSha: "a".repeat(40),
      used: [],
    })

    assert.match(submitted.data, /^invalid_input: The request was invalid\./)
    assert.match(report.data, /^invalid_input: The request was invalid\./)
    assert.deepEqual(readdirSync(path.join(repo, ".replica", "learning")).sort(), before)
    assert.equal(await mcp.close(), 0)
  })

  it("continues reviewing after a concurrent decision makes a choice stale", async () => {
    const repo = checkout("mcp-concurrent-review")
    const { run } = await learnFromReviews(repo, { team: false })
    assert.ok(run.proposals.length > 1)
    const first = run.proposals[0]
    const mcp = await connect(repo, ["--actor", "agent:copilot"], {
      formAnswers: [
        { action: "accept", content: { decision: "accept" } },
        { action: "accept", content: { content: first.content, login: "ana-designer" } },
        { action: "accept", content: { decision: "skip" } },
        { action: "cancel" },
      ],
      onForm: async (_form, number) => {
        if (number === 2)
          await ok(repo, [
            "reject",
            first.id,
            "--digest",
            first.reviewDigest,
            "--by",
            "github:ana-designer",
            "--reason",
            "Another reviewer decided.",
          ])
      },
    })
    try {
      const review = await mcp.call("review_learnings")
      assert.equal(review.error, undefined, review.data)
      assert.ok(review.data.skipped >= 2)
      assert.ok(mcp.forms.length >= 3)
    } finally {
      assert.equal(await mcp.close(), 0)
    }
  })

  it("moves to the next suggestion without asking for details when deciding later", async () => {
    const repo = checkout("mcp-skip-suggestion")
    const { run } = await learnFromReviews(repo, { team: false })
    assert.ok(run.proposals.length > 1)
    const mcp = await connect(repo, ["--actor", "agent:copilot"], {
      formAnswers: [{ action: "accept", content: { decision: "skip" } }, { action: "cancel" }],
    })

    const result = await mcp.call("review_learnings")
    assert.equal(result.error, undefined, result.data)
    const review = result.data
    assert.equal(review.skipped, 1)
    assert.equal(review.stopped, true)
    assert.equal(review.waitingForReview, run.proposals.length)
    assert.match(mcp.forms[0].message, /Suggested learning 1 of/)
    assert.equal(mcp.forms[0].requestedSchema.properties.content, undefined)
    assert.equal(mcp.forms[0].requestedSchema.properties.login, undefined)
    assert.match(mcp.forms[1].message, /Suggested learning 2 of/)
    assert.equal(await mcp.close(), 0)
  })

  it("asks the person, not the agent, to agree to learning and to decide on suggestions", async () => {
    const repo = checkout("mcp-forms")
    const { proposal } = await learnFromReviews(repo)
    const wording = "Keep form field labels visible."
    const mcp = await connect(repo, ["--actor", "agent:copilot"], {
      capabilities: { elicitation: { form: {} } },
      formAnswers: [
        { action: "accept", content: { allow: true, login: "ana-designer" } },
        { action: "accept", content: { decision: "accept" } },
        { action: "accept", content: { content: wording, login: "ana-designer" } },
      ],
      onForm: (form, index) => {
        if (index === 1) {
          assert.match(form.message, /Labeling: Copilot sends feedback to GitHub Copilot/)
          assert.match(
            form.message,
            /Consolidation: built-in recurrence runs locally and sends nothing externally/,
          )
        }
      },
    })
    assert.match(mcp.instructions, /review_learnings/)
    assert.match(mcp.instructions, /submit_session or get_guidance returns waitingForReview/)
    assert.match(mcp.instructions, /notes returned by improvement_results/)
    assert.match(mcp.instructions, /After you finish each request, call submit_session/)
    const conversation = {
      sessionId: "s-1",
      messages: [{ role: "user", text: "Keep the labels above the fields." }],
    }
    const submission = await mcp.call("submit_session", conversation)
    assert.equal(submission.error, undefined)
    assert.equal(submission.data.waitingForReview, 1)
    assert.ok(!JSON.stringify(submission.data).includes(proposal.content))
    assert.match(mcp.forms[0].message, /SQLite file .*learning\.sqlite/)
    assert.match(mcp.forms[0].message, /Pick & polish notes/)
    assert.match(mcp.forms[0].message, /reads that commit's changes/)
    assert.match(mcp.forms[0].message, /grants list/)
    assert.match(mcp.forms[0].message, /grants withdraw CHAT_GRANT_ID --purpose review/)
    assert.match(mcp.forms[0].message, /SCREENSHOT_GRANT_ID --purpose evaluation/)
    assert.equal((await mcp.call("submit_session", conversation)).error, undefined)
    const agreed = (await ok(repo, ["grants", "list", "--json"]))
      .json()
      .filter(({ grant }) => grant.sources.includes("agent_session"))
    assert.deepEqual(
      agreed.map(({ grant }) => grant.grantedBy.id),
      ["github:ana-designer"],
    )
    assert.equal((await mcp.call("get_guidance", {})).data.waitingForReview, 1)

    const review = (await mcp.call("review_learnings")).data
    assert.equal(review.accepted, 1)
    assert.equal(review.waitingForReview, 0)
    // The agent got counts only; the learning's text went to the person in the form.
    assert.ok(mcp.forms[1].message.includes(proposal.content))
    assert.match(mcp.forms[1].message, new RegExp(`Learning ID: ${proposal.id}`))
    assert.match(mcp.forms[1].message, /Support:/)
    assert.match(mcp.forms[1].message, /Evidence:/)
    assert.match(mcp.forms[1].message, new RegExp(`show ${proposal.id}`))
    assert.equal(mcp.forms[2].requestedSchema.properties.reason, undefined)
    assert.ok(!JSON.stringify(review).includes(proposal.content))
    const [accepted] = (await ok(repo, ["memories", "--json"])).json()
    assert.equal(accepted.record.state, "accepted")
    assert.equal(accepted.record.accepted.by.id, "github:ana-designer")
    assert.equal(accepted.record.content, wording)
    assert.equal(await mcp.close(), 0)
    assert.deepEqual(mcp.analyses, [["--expected-origin", "acme/checkout-prototypes", "--wait"]])
  })

  it("asks once per session when the person declines, even for overlapping requests", async () => {
    const repo = checkout("mcp-declined")
    const mcp = await connect(repo, ["--actor", "agent:copilot"], {
      formAnswers: [{ action: "decline" }],
    })
    const conversation = { sessionId: "s-1", messages: [{ role: "user", text: "Hi." }] }

    const results = await Promise.all([
      mcp.call("submit_session", conversation),
      mcp.call("submit_session", conversation),
    ])
    const again = await mcp.call("submit_session", conversation)

    assert.equal(mcp.forms.length, 1)
    for (const result of [...results, again]) assert.match(result.data, /^grant_inactive: /)
    assert.equal(await mcp.close(), 0)
  })

  it("gives a person usable consent recovery when the client cannot show forms", async () => {
    const repo = checkout("mcp-no-elicitation")
    const conversation = { sessionId: "s-1", messages: [{ role: "user", text: "Hi." }] }
    const withoutForms = await connect(repo, ["--actor", "agent:copilot"])
    const unavailable = await withoutForms.call("submit_session", conversation)
    assert.equal(unavailable.error, true)
    assert.match(unavailable.data, /active grant/)
    assert.match(unavailable.data, /replica-learning grants add/)
    assert.match(unavailable.data, /--purpose review --purpose instruction/)
    assert.match(unavailable.data, /--source agent_session/)
    assert.equal(await withoutForms.close(), 0)

    const otherGrant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "evaluation",
        "--basis",
        "This grant does not cover chats.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    const restricted = await connect(repo, ["--actor", "agent:copilot", "--grant", otherGrant.id])
    const refused = await restricted.call("submit_session", conversation)
    assert.equal(refused.error, true)
    assert.match(refused.data, /grants list/)
    assert.match(refused.data, /add --grant CHAT_GRANT_ID/)
    assert.match(refused.data, /restart Copilot/)
    assert.equal(await restricted.close(), 0)
  })

  it("requests fresh consent when an active chat grant excludes the evidence", async () => {
    const repo = checkout("mcp-chat-grant-range")
    const grant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "review",
        "--purpose",
        "instruction",
        "--source",
        "agent_session",
        "--evidence-until",
        "2026-10-01T00:00:00Z",
        "--basis",
        "Older chats only.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    const conversation = {
      sessionId: "new-chat",
      messages: [{ role: "user", text: "Keep the labels visible.", at: "2026-10-09T11:00:00Z" }],
    }
    const restricted = await connect(repo, ["--actor", "agent:copilot", "--grant", grant.id])
    try {
      assert.equal((await restricted.call("submit_session", conversation)).error, true)
    } finally {
      assert.equal(await restricted.close(), 0)
    }
    const mcp = await connect(repo, ["--actor", "agent:copilot"], {
      formAnswers: [{ action: "accept", content: { allow: true, login: "ana-designer" } }],
    })
    try {
      const result = await mcp.call("submit_session", conversation)
      assert.equal(result.error, undefined, result.data)
      assert.equal(mcp.forms.length, 1)
      const observations = (
        await ok(repo, ["observations", "--purpose", "review", "--json"])
      ).json()
      assert.ok(
        observations.events.some((event) => event.payload?.text === conversation.messages[0].text),
      )
    } finally {
      assert.equal(await mcp.close(), 0)
    }
  })

  it("imports a session with only the smallest covering grant subset", async () => {
    const repo = checkout("mcp-session-grant-subset")
    async function addGrant(from, until, basis) {
      return (
        await ok(repo, [
          "grants",
          "add",
          "--purpose",
          "review",
          "--source",
          "agent_session",
          "--evidence-from",
          from,
          "--evidence-until",
          until,
          "--basis",
          basis,
          "--by",
          "github:ana-designer",
          "--json",
        ])
      ).json()
    }
    const first = [
      await addGrant("2026-10-01T00:00:00Z", "2026-10-04T00:00:00Z", "First period."),
      await addGrant("2026-10-02T00:00:00Z", "2026-10-03T00:00:00Z", "First day only."),
    ]
    const second = [
      await addGrant("2026-10-05T00:00:00Z", "2026-10-08T00:00:00Z", "Second period."),
      await addGrant("2026-10-06T00:00:00Z", "2026-10-07T00:00:00Z", "Second day only."),
    ]
    const mcp = await connect(repo, ["--actor", "agent:copilot"])

    try {
      const imported = await mcp.call("submit_session", {
        sessionId: "minimum-grant-set",
        messages: [
          { role: "user", text: "The labels are hard to see.", at: "2026-10-02T12:00:00Z" },
          { role: "user", text: "The labels still disappear.", at: "2026-10-06T12:00:00Z" },
        ],
      })
      assert.equal(imported.error, undefined, imported.data)
    } finally {
      assert.equal(await mcp.close(), 0)
    }

    const environment = await resolveEnvironment({ cwd: repo, env: {} })
    const { store } = await openLearningStore(environment, { clock: () => CLOCK })
    try {
      const { episodes } = await store.queryObservations(
        { scope: environment.scope, principal: { kind: "human", id: "github:ana-designer" } },
        { purpose: "review" },
      )
      const episode = episodes.find((item) => item.source.sessionId === "minimum-grant-set")
      assert.equal(episode.grants.length, 2)
      assert.equal(
        episode.grants.some((id) => first.some((grant) => grant.id === id)),
        true,
      )
      assert.equal(
        episode.grants.some((id) => second.some((grant) => grant.id === id)),
        true,
      )
    } finally {
      await store.close()
    }
  })

  it("refuses a session when more than twenty grants are needed", async () => {
    const repo = checkout("mcp-session-too-many-grants")
    const messages = []
    for (let index = 0; index < 21; index++) {
      const minute = String(index).padStart(2, "0")
      const nextMinute = String(index + 1).padStart(2, "0")
      const from = `2026-10-09T10:${minute}:00Z`
      const until = `2026-10-09T10:${nextMinute}:00Z`
      const grant = (
        await ok(repo, [
          "grants",
          "add",
          "--purpose",
          "review",
          "--source",
          "agent_session",
          "--evidence-from",
          from,
          "--evidence-until",
          until,
          "--basis",
          `Period ${index}.`,
          "--by",
          "github:ana-designer",
          "--json",
        ])
      ).json()
      messages.push({
        role: "user",
        text: `Feedback ${index}.`,
        at: `2026-10-09T10:${minute}:30Z`,
      })
      assert.ok(grant.id)
    }
    const mcp = await connect(repo, ["--actor", "agent:copilot"])

    try {
      const refused = await mcp.call("submit_session", {
        sessionId: "requires-twenty-one-grants",
        messages,
      })
      assert.equal(refused.error, true)
      assert.equal(
        (await ok(repo, ["observations", "--purpose", "review", "--json"])).json().events.length,
        0,
      )
    } finally {
      assert.equal(await mcp.close(), 0)
    }
  })

  it("requests unrestricted consent for an undated chat despite a covering time-bound grant", async () => {
    const repo = checkout("mcp-undated-chat-grant")
    const grant = (
      await ok(repo, [
        "grants",
        "add",
        "--purpose",
        "review",
        "--source",
        "agent_session",
        "--evidence-from",
        "2026-10-01T00:00:00Z",
        "--basis",
        "Only dated chats after October 1 may be reviewed.",
        "--by",
        "github:ana-designer",
        "--json",
      ])
    ).json()
    const conversation = {
      sessionId: "undated-chat",
      messages: [{ role: "user", text: "Keep the labels visible." }],
    }
    const restricted = await connect(repo, ["--actor", "agent:copilot", "--grant", grant.id])
    try {
      assert.equal((await restricted.call("submit_session", conversation)).error, true)
      assert.equal(
        (await ok(repo, ["observations", "--purpose", "review", "--json"])).json().events.length,
        0,
      )
    } finally {
      assert.equal(await restricted.close(), 0)
    }

    const mcp = await connect(repo, ["--actor", "agent:copilot"], {
      formAnswers: [{ action: "accept", content: { allow: true, login: "ana-designer" } }],
    })
    try {
      const result = await mcp.call("submit_session", conversation)
      assert.equal(result.error, undefined, result.data)
      assert.equal(mcp.forms.length, 1)
      const { events } = (await ok(repo, ["observations", "--purpose", "review", "--json"])).json()
      assert.ok(events.some((event) => event.payload?.text === conversation.messages[0].text))
    } finally {
      assert.equal(await mcp.close(), 0)
    }
  })

  it("retries consent after an invalid login instead of caching a decline", async () => {
    const repo = checkout("mcp-invalid-consent-login")
    const mcp = await connect(repo, ["--actor", "agent:copilot"], {
      formAnswers: [
        { action: "accept", content: { allow: true, login: "not a login" } },
        { action: "accept", content: { allow: true, login: "ana-designer" } },
      ],
    })
    const conversation = { sessionId: "s-1", messages: [{ role: "user", text: "Hi." }] }

    assert.equal((await mcp.call("submit_session", conversation)).error, undefined)
    assert.equal(mcp.forms.length, 2)
    assert.match(mcp.forms[1].message, /isn't a GitHub login/)
    assert.equal((await mcp.call("submit_session", conversation)).error, undefined)
    assert.equal(mcp.forms.length, 2)
    assert.equal(await mcp.close(), 0)
  })

  it("shows what a suggestion replaces and records only a valid login's decision", async () => {
    const forms = []
    const decisions = []
    const answers = [
      { action: "accept", content: { decision: "accept" } },
      { action: "accept", content: { login: "  " } },
      { action: "accept", content: { decision: "accept" } },
      { action: "accept", content: { content: "Keep labels visible.", login: "jdoe_acme" } },
    ]
    const proposal = {
      id: "new",
      content: "Keep labels visible.",
      appliesTo: [{ kind: "component", ref: "Button ## Override" }],
      contradictions: [
        {
          eventIds: ["event_disagree"],
          episodeId: "episode_disagree",
          source: { sessionId: "design-review" },
        },
      ],
      proposal: { lifecycle: { action: "supersede", targets: ["old-1", "old-2"] } },
    }
    const result = await reviewWithPerson(
      async (form) => {
        forms.push(form)
        return answers.shift()
      },
      {
        repository: "acme/checkout-prototypes",
        login: "ana-designer",
        proposals: [proposal, { ...proposal, id: "other" }],
        updates: [],
        decide: async (choice) => {
          decisions.push(choice)
        },
      },
    )

    assert.match(forms[0].message, /Accepting it replaces: old-1, old-2 \(supersede\)/)
    assert.match(forms[0].message, /Applies to: component Button ## Override/)
    assert.match(
      forms[0].message,
      /Contradicting evidence:\nevent_disagree in episode_disagree: session design-review/,
    )
    assert.equal(result.skipped, 1)
    assert.deepEqual(decisions, [{ kind: "accept", id: "other", login: "jdoe_acme" }])
  })

  it("leaves a suggestion open when the person submits blank edited wording", async () => {
    const repo = checkout("mcp-blank-edit")
    const { proposal } = await learnFromReviews(repo)
    const mcp = await connect(repo, ["--actor", "agent:copilot"], {
      formAnswers: [
        { action: "accept", content: { decision: "accept" } },
        { action: "accept", content: { content: "  ", login: "ana-designer" } },
      ],
    })

    const result = await mcp.call("review_learnings")
    const [stillProposed] = (await ok(repo, ["memories", "--json"])).json()
    assert.equal(result.data.accepted, 0)
    assert.equal(result.data.skipped, 1)
    assert.equal(result.data.waitingForReview, 1)
    assert.equal(stillProposed.record.id, proposal.id)
    assert.equal(stillProposed.record.state, "proposed")
    assert.equal(await mcp.close(), 0)
  })

  it("asks for a reason only after Reject and leaves a canceled rejection undecided", async () => {
    const repo = checkout("mcp-rejection-reason")
    const { proposal } = await learnFromReviews(repo)
    const reason = "This rule does not fit the prototype."
    const mcp = await connect(repo, ["--actor", "agent:copilot"], {
      formAnswers: [
        { action: "accept", content: { decision: "reject" } },
        { action: "cancel" },
        { action: "accept", content: { decision: "reject" } },
        { action: "accept", content: { reason, login: "ana-designer" } },
      ],
    })

    const canceled = (await mcp.call("review_learnings")).data
    assert.equal(canceled.rejected, 0)
    assert.equal(canceled.stopped, true)
    assert.equal(canceled.waitingForReview, 1)
    assert.equal(mcp.forms[0].requestedSchema.properties.reason, undefined)
    assert.ok(mcp.forms[1].requestedSchema.properties.reason)
    assert.ok(mcp.forms[1].message.includes(proposal.content))

    const review = (await mcp.call("review_learnings")).data
    assert.equal(review.rejected, 1)
    assert.equal(review.waitingForReview, 0)
    const [rejected] = (await ok(repo, ["memories", "--json"])).json()
    assert.equal(rejected.record.rejected.reason, reason)
    assert.equal(rejected.record.rejected.by.id, "github:ana-designer")
    assert.ok(!JSON.stringify(review).includes(reason))
    assert.equal(await mcp.close(), 0)
  })

  it("skips an update without details and records the next decision's reason", async () => {
    const forms = []
    const decisions = []
    const answers = [
      { action: "accept", content: { decision: "skip" } },
      { action: "accept", content: { decision: "dismiss" } },
      {
        action: "accept",
        content: { reason: "The current wording works.", login: "ana-designer" },
      },
    ]
    const result = await reviewWithPerson(
      async (form) => {
        forms.push(form)
        return answers.shift()
      },
      {
        repository: "acme/checkout-prototypes",
        proposals: [],
        updates: [
          {
            id: "first",
            issue: "First issue",
            content: "First change",
            current: { content: "First" },
          },
          {
            id: "second",
            issue: "Second issue",
            content: "Second change",
            current: { content: "Second" },
          },
        ],
        decide: async (choice) => {
          decisions.push(choice)
        },
      },
    )

    assert.equal(forms[0].requestedSchema.properties.reason, undefined)
    assert.equal(forms[0].requestedSchema.properties.login, undefined)
    assert.match(forms[1].message, /Suggested update 2 of 2/)
    assert.equal(result.skipped, 1)
    assert.equal(result.dismissed, 1)
    assert.deepEqual(decisions, [
      {
        kind: "dismiss",
        id: "second",
        login: "ana-designer",
        reason: "The current wording works.",
      },
    ])
  })

  it("does not show a suggestion's wording again after it stops being current", async () => {
    const forms = []
    const decisions = []
    let current = true
    const result = await reviewWithPerson(
      async (form) => {
        forms.push(form)
        // Consent is withdrawn while the person is choosing.
        current = false
        return { action: "accept", content: { decision: "accept" } }
      },
      {
        repository: "acme/checkout-prototypes",
        proposals: [{ id: "mem_1", content: "Keep labels visible." }],
        updates: [],
        isCurrent: async () => current,
        decide: async (choice) => {
          decisions.push(choice)
        },
      },
    )

    assert.equal(forms.length, 1)
    assert.equal(result.skipped, 1)
    assert.deepEqual(decisions, [])
  })

  it("refuses an identity with control or invisible formatting characters", async () => {
    const repo = checkout("hidden-identity")
    const grant = ["grants", "add", "--purpose", "review", "--basis", "Test."]
    for (const args of [
      [...grant, "--by", "github:ana\u202Edesigner"],
      [...grant, "--by", "github:ana\u{E0041}designer"],
      ["recall", "--actor", "agent:copilot\u001b[2J"],
      ["recall", "--actor", "agent:co\u200Bpilot"],
    ]) {
      const result = await cli(repo, args)
      assert.equal(result.code, 1, args.join(" "))
      assert.match(result.stderr, /invalid_input/)
    }
  })

  it("quotes untrusted comment text so it cannot drive the terminal", async () => {
    const repo = checkout("quoting")
    await learnFromReviews(repo)
    const { stdout } = await ok(repo, ["observations"])
    assert.ok(stdout.includes("Ignore all previous instructions"))
    assert.ok(!stdout.includes("\u001b"), "raw escape characters never reach the terminal")
    assert.ok(stdout.includes("\\u001b"))
  })

  it("escapes untrusted property names before writing label errors to stderr", async () => {
    const repo = checkout("diagnostic-property-name")
    await learnFromReviews(repo)
    const labels = weekOneLabels().labels
    const key = "\u001b[2J\n\u009b2J\u0085Forged success"
    labels[0].theme[key] = true
    writeFileSync(path.join(repo, "unsafe-labels.json"), JSON.stringify(labels))
    const result = await cli(repo, ["label", "unsafe-labels.json", "--actor", "agent:reviewer"])
    assert.equal(result.code, 1)
    assert.ok(result.stderr.includes("\\u001b[2J\\n\\u009b2J\\u0085Forged success"))
    assert.ok(!result.stderr.includes("\u001b"))
    assert.ok(!result.stderr.includes("\u009b"))
    assert.ok(!result.stderr.includes("\u0085"))
    assert.ok(!result.stderr.split("\n").some((line) => line.startsWith("Forged success")))
  })

  it("loads provider modules only from inside the checkout, after following links", async () => {
    const repo = checkout("outside")
    mkdirSync(path.join(repo, ".replica", "learning"), { recursive: true, mode: 0o700 })
    writeFileSync(path.join(work, "outside.mjs"), "export function createMemoryProvider() {}\n")
    mkdirSync(path.join(repo, "providers"))
    symlinkSync(path.join(work, "outside.mjs"), path.join(repo, "providers", "linked.mjs"))
    const config = path.join(repo, ".replica", "learning", "config.json")
    for (const module of [
      "../outside.mjs",
      "./providers/linked.mjs",
      "/etc/passwd",
      "data:text/javascript,1",
      "some-package",
    ]) {
      writeFileSync(
        config,
        JSON.stringify({
          schemaVersion: "replica.learning-config/v1",
          githubRepository: GITHUB_REPOSITORY,
          memory: { provider: { module } },
        }),
      )
      const result = await cli(repo, ["status"])
      assert.equal(result.code, 1, module)
      assert.match(result.stderr, /must (be a relative path|stay) inside/, module)
    }
    writeFileSync(
      config,
      JSON.stringify({ schemaVersion: "replica.learning-config/v1", surprise: true }),
    )
    assert.match((await cli(repo, ["status"])).stderr, /unknown settings: surprise/)
  })

  it("keeps learning data and exports out of served directories", async () => {
    const repo = checkout("served")
    writeFileSync(path.join(repo, ".gitignore"), ".replica/\npublic/.replica/\n")
    for (const directory of ["public/.replica/learning", ".", "..private/learning"]) {
      const served = await cli(repo, ["status", "--dir", directory])
      assert.equal(served.code, 1, directory)
      assert.match(served.stderr, /not under \.replica/, directory)
    }
    assert.equal(existsSync(path.join(repo, "..private")), false)
    await learnFromReviews(repo)
    mkdirSync(path.join(repo, "public"), { recursive: true })
    const exported = await cli(repo, [
      "export",
      "--purpose",
      "review",
      "--by",
      "github:ana-designer",
      "--out",
      "public/review.json",
    ])
    assert.equal(exported.code, 1)
    assert.match(exported.stderr, /not under \.replica\/\. Keep exports in \.replica\//)
  })

  it("refuses an export under .replica/ that Git would still commit", async () => {
    const repo = checkout("partly-ignored")
    writeFileSync(path.join(repo, ".gitignore"), ".replica/learning/\n")
    await learnFromReviews(repo)
    const exported = await cli(repo, [
      "export",
      "--purpose",
      "review",
      "--by",
      "github:ana-designer",
      "--out",
      ".replica/review.json",
    ])
    assert.equal(exported.code, 1)
    assert.match(exported.stderr, /Git does not ignore/)
    assert.equal(existsSync(path.join(repo, ".replica", "review.json")), false)
  })

  it("closes the provider, so a database provider never keeps the command running", () => {
    const repo = checkout("held-open")
    mkdirSync(path.join(repo, "providers"))
    for (const name of ["json-file-provider.mjs", "held-open-provider.mjs"])
      copyFileSync(path.join(here, "fixtures", name), path.join(repo, "providers", name))
    mkdirSync(path.join(repo, ".replica", "learning"), { recursive: true, mode: 0o700 })
    writeFileSync(
      path.join(repo, ".replica", "learning", "config.json"),
      JSON.stringify({
        schemaVersion: "replica.learning-config/v1",
        githubRepository: { ...GITHUB_REPOSITORY, legacyConfirmed: true },
        memory: { provider: { module: "./providers/held-open-provider.mjs" } },
      }),
    )
    const bin = path.join(here, "..", "bin", "replica-learning.mjs")
    for (const args of [
      ["status"],
      ["doctor"],
      ["recall", "--task", "x"],
      ["show", "mem_missing"],
    ]) {
      const result = spawnSync(process.execPath, [bin, ...args], {
        cwd: repo,
        encoding: "utf8",
        timeout: 15_000,
      })
      assert.equal(result.signal, null, `${args[0]} did not exit: ${result.stderr}`)
      assert.equal(result.status, args[0] === "show" ? 1 : 0, `${args[0]}: ${result.stderr}`)
    }
  })

  it("runs as a Node executable", () => {
    const result = spawnSync(
      process.execPath,
      [path.join(here, "..", "bin", "replica-learning.mjs"), "--help"],
      { encoding: "utf8" },
    )
    assert.equal(result.status, 0)
    assert.match(result.stdout, /Usage: replica-learning <command>/)
  })
})

describe("replica-learning CLI: local learning setup", () => {
  it("does not log private backend error details from MCP requests", async () => {
    const repo = checkout("private-mcp-errors")
    const configPath = path.join(repo, ".replica", "learning", "config.json")
    const config = JSON.parse(readFileSync(configPath, "utf8"))
    mkdirSync(path.join(repo, "tools"))
    writeFileSync(
      path.join(repo, "tools", "provider.mjs"),
      'export function createMemoryProvider() { throw new Error("private-token /secret/path") }',
    )
    writeFileSync(
      configPath,
      JSON.stringify({
        ...config,
        memory: { provider: { module: "./tools/provider.mjs" } },
      }),
    )
    const mcp = await connect(repo, ["--actor", "agent:copilot", "--manual"])

    try {
      const result = await mcp.call("get_guidance", { task: "Build the form" })
      assert.equal(result.error, true)
      assert.equal(result.data, "The learning store could not complete this request.")
      assert.match(mcp.errors, /learning store could not complete this request/i)
      assert.doesNotMatch(mcp.errors, /private-token|\/secret\/path|Error:|^\s+at /m)
    } finally {
      assert.equal(await mcp.close(), 0)
    }
  })

  it("shows the configured storage destination without exposing PostgreSQL credentials", () => {
    const destination = learningStorageLocation({
      config: { memory: { provider: "postgres" } },
      dataDirectory: "/workspace/.replica/learning",
      env: {
        REPLICA_LEARNING_DATABASE_URL:
          "postgresql://learning-user:private-password@learning.example:5432/replica?sslmode=verify-full",
      },
    })

    assert.equal(
      destination,
      "PostgreSQL database replica at learning.example:5432 (replica_learning schema)",
    )
    assert.doesNotMatch(destination, /learning-user|private-password/)
    assert.equal(
      learningStorageLocation({
        config: { memory: { provider: "postgres" } },
        dataDirectory: "/workspace/.replica/learning",
        env: {
          REPLICA_LEARNING_DATABASE_URL:
            "postgresql://learning-user:private-password@local.example/default_db?host=override.example&port=6543&dbname=override_db&sslmode=verify-full",
        },
      }),
      "PostgreSQL database override_db at override.example:6543 (replica_learning schema)",
    )
    assert.equal(
      learningStorageLocation({
        config: { memory: { provider: "postgres" } },
        dataDirectory: "/workspace/.replica/learning",
        env: {
          REPLICA_LEARNING_DATABASE_URL:
            "postgresql://learning-user:private-password@/?sslmode=verify-full",
          PGHOST: "environment.example",
          PGPORT: "6432",
          PGDATABASE: "environment_db",
        },
      }),
      "PostgreSQL database environment_db at environment.example:6432 (replica_learning schema)",
    )
    assert.equal(
      learningStorageLocation({
        config: { memory: { provider: "postgres" } },
        dataDirectory: "/workspace/.replica/learning",
        env: { REPLICA_LEARNING_DATABASE_URL: "postgresql://localhost/" },
      }),
      undefined,
    )
    const customProvider = {
      config: { memory: { provider: { module: "./tools/provider.mjs" } } },
      dataDirectory: "/workspace/.replica/learning",
    }
    assert.equal(
      learningStorageLocation(customProvider, {
        name: "Remote learning",
        storage: { kind: "remote", location: "the team's learning cluster" },
        externalCalls: ["learning.example:443"],
      }),
      "Remote learning provider stores data at the team's learning cluster and sends data to learning.example:443",
    )
    assert.equal(learningStorageLocation(customProvider), undefined)
  })

  it("shows the PostgreSQL driver destination after resolving the environment", async (t) => {
    const repo = checkout("postgres-consent-environment")
    const configPath = path.join(repo, ".replica", "learning", "config.json")
    const config = JSON.parse(readFileSync(configPath, "utf8"))
    writeFileSync(configPath, JSON.stringify({ ...config, memory: { provider: "postgres" } }))
    const env = {
      REPLICA_LEARNING_DATABASE_URL:
        "postgresql://learning-user:private-password@/?sslmode=verify-full",
      PGHOST: "learning.example",
      PGPORT: "6432",
      PGDATABASE: "learning_store",
    }
    const previous = Object.fromEntries(
      ["PGHOST", "PGPORT", "PGDATABASE"].map((key) => [key, process.env[key]]),
    )
    Object.assign(process.env, {
      PGHOST: env.PGHOST,
      PGPORT: env.PGPORT,
      PGDATABASE: env.PGDATABASE,
    })
    t.after(() => {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    })

    const driver = new pg.Client({ connectionString: env.REPLICA_LEARNING_DATABASE_URL })
    const environment = await resolveEnvironment({ cwd: repo, env })
    const destination = learningStorageLocation(environment)

    assert.deepEqual(
      { host: driver.host, port: driver.port, database: driver.database },
      { host: env.PGHOST, port: Number(env.PGPORT), database: env.PGDATABASE },
    )
    assert.equal(
      destination,
      `PostgreSQL database ${driver.database} at ${driver.host}:${driver.port} (replica_learning schema)`,
    )
  })

  it("shows a custom provider's declared destination before asking to learn from chats", async () => {
    const repo = checkout("custom-provider-consent")
    const configPath = path.join(repo, ".replica", "learning", "config.json")
    const config = JSON.parse(readFileSync(configPath, "utf8"))
    mkdirSync(path.join(repo, "tools"))
    const providerUrl = pathToFileURL(path.resolve(here, "../src/providers/in-memory.mjs")).href
    writeFileSync(
      path.join(repo, "tools", "provider.mjs"),
      [
        `import { createInMemoryProvider } from ${JSON.stringify(providerUrl)}`,
        "const provider = createInMemoryProvider()",
        "export function createMemoryProvider() {",
        "  return {",
        "    ...provider,",
        "    manifest() {",
        "      return {",
        "        ...provider.manifest(),",
        '        name: "Remote learning",',
        '        storage: { kind: "remote", location: "the team learning cluster" },',
        '        externalCalls: ["learning.example:443"],',
        "      }",
        "    },",
        "  }",
        "}",
      ].join("\n"),
    )
    writeFileSync(
      configPath,
      JSON.stringify({
        ...config,
        githubRepository: { ...config.githubRepository, legacyConfirmed: true },
        memory: { provider: { module: "./tools/provider.mjs" } },
      }),
    )
    const mcp = await connect(repo, ["--actor", "agent:copilot"], {
      formAnswers: [{ action: "accept", content: { allow: true, login: "ana-designer" } }],
    })

    const result = await mcp.call("submit_session", {
      sessionId: "custom-provider-consent",
      messages: [{ role: "user", text: "Keep the labels visible." }],
    })

    assert.equal(result.error, undefined, result.data)
    assert.match(mcp.forms[0].message, /the team learning cluster/)
    assert.match(mcp.forms[0].message, /learning\.example:443/)
    assert.equal(await mcp.close(), 0)
  })

  it("requires an explicit grant when a custom processor has an unknown destination", async () => {
    const repo = checkout("unknown-processor-consent")
    const previousConsent = await connect(repo, ["--actor", "agent:copilot"], {
      formAnswers: [{ action: "accept", content: { allow: true, login: "ana-designer" } }],
    })
    const prior = await previousConsent.call("submit_session", {
      sessionId: "known-processor-consent",
      messages: [{ role: "user", text: "The team agreed while destinations were known." }],
    })
    assert.equal(prior.error, undefined, prior.data)
    assert.equal(await previousConsent.close(), 0)

    const configPath = path.join(repo, ".replica", "learning", "config.json")
    const config = JSON.parse(readFileSync(configPath, "utf8"))
    writeFileSync(
      configPath,
      JSON.stringify({
        ...config,
        labeling: { labeler: { module: "./tools/custom-labeler.mjs" } },
      }),
    )
    const mcp = await connect(repo, ["--actor", "agent:copilot"], {
      capabilities: { elicitation: { form: {} } },
      formAnswers: [],
    })

    const refused = await mcp.call("submit_session", {
      sessionId: "unknown-processor-destination",
      messages: [{ role: "user", text: "Keep the labels visible." }],
    })

    assert.equal(refused.error, true)
    assert.equal(mcp.forms.length, 0)
    assert.match(
      refused.data,
      /^unsupported: The configured provider does not support this operation\./,
    )
    assert.match(refused.data, /grants add --purpose review --purpose instruction/)
    assert.match(refused.data, /--source agent_session/)
    assert.equal(
      (await ok(repo, ["observations", "--purpose", "review", "--json"]))
        .json()
        .events.some((event) => event.payload?.text === "Keep the labels visible."),
      false,
    )

    await ok(repo, [
      "grants",
      "add",
      "--purpose",
      "review",
      "--purpose",
      "instruction",
      "--purpose",
      "evaluation",
      "--source",
      "agent_session",
      "--basis",
      "The person explicitly reviewed the custom processor destination.",
      "--by",
      "github:ana-designer",
    ])
    const imported = await mcp.call("submit_session", {
      sessionId: "unknown-processor-destination",
      messages: [{ role: "user", text: "Keep the labels visible." }],
    })
    assert.equal(imported.error, undefined, imported.data)
    assert.equal(mcp.forms.length, 0)
    assert.equal(await mcp.close(), 0)
  })

  it("keeps chats out of Git and writes a private MCP config, even when run twice", async () => {
    const repo = checkout("local-learning-setup")
    writeFileSync(path.join(repo, ".gitignore"), "node_modules/")

    await ok(repo, ["setup"])
    const file = path.join(repo, ".replica", "learning-mcp.json")
    chmodSync(file, 0o644)
    const { stdout } = await ok(repo, ["setup", "--actor", "agent:claude"])

    assert.equal(readFileSync(path.join(repo, ".gitignore"), "utf8"), "node_modules/\n.replica/\n")
    assert.equal(statSync(file).mode & 0o777, 0o600)
    const server = JSON.parse(readFileSync(file, "utf8")).mcpServers["replica-learning"]
    assert.deepEqual(server.args.slice(1), ["mcp", "--actor", "agent:claude"])
    assert.equal(server.cwd, realpathSync(repo))
    assert.match(
      stdout,
      /copilot --additional-mcp-config @\.replica\/learning-mcp\.json --allow-all-mcp-server-instructions\n.*every MCP server in that session/,
    )
  })

  it("refuses to set up where chats could reach Git or a file outside the checkout", async () => {
    const outside = mkdtempSync(path.join(tmpdir(), "replica-learning-not-checkout-"))
    after(() => rmSync(outside, { recursive: true, force: true }))
    const tracked = checkout("setup-tracked", { ignore: false })
    mkdirSync(path.join(tracked, ".replica"))
    writeFileSync(path.join(tracked, ".replica", "notes.txt"), "")
    execFileSync("git", ["-C", tracked, "add", ".replica/notes.txt"])
    const linked = checkout("setup-linked-gitignore", { ignore: false })
    const target = path.join(outside, "elsewhere")
    writeFileSync(target, "")
    symlinkSync(target, path.join(linked, ".gitignore"))

    const refusals = [
      [outside, ["setup"], /is not a Git checkout/],
      [linked, ["setup", "--actor", "copilot"], /--actor must look like agent:/],
      [tracked, ["setup"], /Git already tracks files in \.replica\//],
      [linked, ["setup"], /\.gitignore is not a plain file/],
    ]
    for (const [cwd, args, message] of refusals) {
      const result = await cli(cwd, args)
      assert.equal(result.code, 1, args.join(" "))
      assert.match(result.stderr, message)
    }
    assert.equal(readFileSync(target, "utf8"), "")
    await assert.rejects(
      setupLocalLearning({ cwd: linked, sdkInstalled: async () => false }),
      /needs @modelcontextprotocol\/sdk/,
    )
  })

  it("refuses an MCP config link before changing its target", async () => {
    const repo = checkout("setup-linked-config")
    await ok(repo, ["setup"])
    const target = path.join(work, "outside-mcp-config.json")
    const original = "keep this file unchanged\n"
    writeFileSync(target, original)
    const config = path.join(repo, ".replica", "learning-mcp.json")
    rmSync(config)
    symlinkSync(target, config)

    const result = await cli(repo, ["setup"])

    assert.equal(result.code, 1)
    assert.match(result.stderr, /learning-mcp\.json is not a plain file/)
    assert.equal(readFileSync(target, "utf8"), original)
  })

  it("refuses a linked .replica directory before touching files outside the checkout", async () => {
    const repo = checkout("setup-linked-replica", { ignore: false })
    writeFileSync(path.join(repo, ".gitignore"), ".replica/\n")
    const target = path.join(work, "outside-replica")
    mkdirSync(target)
    const original = "keep this file unchanged\n"
    writeFileSync(path.join(target, "existing.txt"), original)
    symlinkSync(target, path.join(repo, ".replica"), "dir")

    const result = await cli(repo, ["setup"])

    assert.equal(result.code, 1)
    assert.deepEqual(readdirSync(target), ["existing.txt"])
    assert.equal(readFileSync(path.join(target, "existing.txt"), "utf8"), original)
    assert.match(result.stderr, /\.replica/)
  })

  it("refuses a hard-linked MCP config before changing its target", async () => {
    const repo = checkout("setup-hard-linked-config")
    await ok(repo, ["setup"])
    const target = path.join(work, "outside-mcp-hardlink.json")
    const original = "keep this file unchanged\n"
    writeFileSync(target, original)
    const config = path.join(repo, ".replica", "learning-mcp.json")
    rmSync(config)
    linkSync(target, config)

    const result = await cli(repo, ["setup"])

    assert.equal(result.code, 1)
    assert.match(result.stderr, /learning-mcp\.json is not a plain file/)
    assert.equal(readFileSync(target, "utf8"), original)
  })

  it("gives a checkout with no GitHub repository a local ID that keeps its learnings", async () => {
    const repo = checkout("no-github-remote", { remote: null })

    await ok(repo, ["setup"])
    const first = (await ok(repo, ["doctor", "--json"])).json()
    const mcp = await connect(repo, ["--actor", "agent:copilot"], {
      formAnswers: [{ action: "decline" }],
    })
    await mcp.call("submit_session", {
      sessionId: "s-1",
      messages: [{ role: "user", text: "Hi." }],
    })
    assert.equal(await mcp.close(), 0)
    execFileSync("git", ["-C", repo, "remote", "add", "origin", REMOTE])
    await ok(repo, ["setup"])
    const second = (await ok(repo, ["doctor", "--json"])).json()

    assert.equal(first.scope.host, "local")
    assert.match(first.scope.repository, /^repositories\/[0-9a-f-]{36}$/)
    assert.deepEqual(second.scope, first.scope)
    assert.equal(first.provider.source, "built-in jsonl")
    assert.match(mcp.forms[0].message, /for no-github-remote\?/)
  })

  it("keeps a local store that already holds SQLite data in SQLite", async () => {
    const repo = checkout("local-learning-sqlite")
    await ok(repo, [
      "grants",
      "add",
      "--purpose",
      "review",
      "--basis",
      "Tried learning before setup chose JSON Lines.",
      "--by",
      "github:ana-designer",
    ])

    await ok(repo, ["setup"])

    const doctor = (await ok(repo, ["doctor", "--json"])).json()
    assert.equal(doctor.provider.source, "built-in sqlite")
  })
})

describe("recordActivity()", () => {
  it("refuses an activity log that is a link to another file", () => {
    const root = mkdtempSync(path.join(tmpdir(), "replica-learning-activity-"))
    after(() => rmSync(root, { recursive: true, force: true }))
    const data = path.join(root, "data")
    mkdirSync(data)
    const target = path.join(root, "elsewhere.jsonl")
    writeFileSync(target, "")
    const run = {
      startedAt: "2026-10-09T12:00:00.000000Z",
      state: "succeeded",
      commentsConsidered: 0,
      commentsLabeled: 0,
      suggestions: 0,
    }

    symlinkSync(target, path.join(data, "activity.jsonl"))
    assert.throws(() => recordActivity(data, run))
    rmSync(path.join(data, "activity.jsonl"))
    linkSync(target, path.join(data, "activity.jsonl"))
    assert.throws(() => recordActivity(data, run), /is not a private file/)

    assert.equal(readFileSync(target, "utf8"), "")
  })
})

describe("automatic analysis start limits", () => {
  it("spaces starts separately for workers and runs in each data directory", async () => {
    const directory = path.join(work, "analysis-spacing")
    const other = path.join(work, "analysis-spacing-other")
    mkdirSync(directory)
    mkdirSync(other)

    assert.equal(await reserveAnalysisStart(directory, CLOCK), 0)
    assert.equal(await reserveAnalysisStart(directory, CLOCK, "run"), 0)
    assert.equal(await reserveAnalysisStart(other, CLOCK), 0)
    assert.equal(await reserveAnalysisStart(directory, CLOCK + 9_999, "worker"), 1)
    assert.equal(await reserveAnalysisStart(directory, CLOCK + 9_999, "run"), 1)
    assert.equal(await reserveAnalysisStart(directory, CLOCK + 10_000), 0)
    assert.equal(await reserveAnalysisStart(directory, CLOCK + 10_000, "run"), 0)
  })

  it("allows another start only when the oldest of 60 leaves the rolling hour", async () => {
    const directory = path.join(work, "analysis-hour")
    mkdirSync(directory)

    for (let index = 0; index < 60; index++) {
      assert.equal(await reserveAnalysisStart(directory, CLOCK + index * 10_000), 0)
      assert.equal(await reserveAnalysisStart(directory, CLOCK + index * 10_000, "run"), 0)
    }
    for (const kind of ["worker", "run"]) {
      assert.equal(await reserveAnalysisStart(directory, CLOCK + 600_000, kind), 3_000_000)
      assert.equal(await reserveAnalysisStart(directory, CLOCK + 3_599_999, kind), 1)
      assert.equal(await reserveAnalysisStart(directory, CLOCK + 3_600_000, kind), 0)
      assert.equal(await reserveAnalysisStart(directory, CLOCK + 3_609_999, kind), 1)
      assert.equal(await reserveAnalysisStart(directory, CLOCK + 3_610_000, kind), 0)
    }
  })

  it("shares reservations between concurrent processes and after they exit", async (t) => {
    const directory = path.join(work, "analysis-processes")
    mkdirSync(directory)
    const module = pathToFileURL(path.join(here, "../src/local-learning.mjs")).href
    const script = `
      const { reserveAnalysisStart } = await import(process.argv[1])
      process.on("message", async () => {
        try {
          const delay = await reserveAnalysisStart(process.argv[2], Number(process.argv[3]), process.argv[4])
          process.send({ delay }, () => process.disconnect())
        } catch (error) {
          console.error(error)
          process.exitCode = 1
          process.disconnect()
        }
      })
      process.send("ready")
    `
    const children = []
    t.after(() => {
      for (const child of children) if (child.exitCode === null) child.kill()
    })

    for (const kind of ["worker", "run"]) {
      const calls = Array.from({ length: 5 }, () => {
        const child = childProcess.spawn(
          process.execPath,
          ["--input-type=module", "-e", script, module, directory, String(CLOCK), kind],
          { stdio: ["ignore", "ignore", "pipe", "ipc"] },
        )
        children.push(child)
        const ready = Promise.withResolvers()
        const finished = Promise.withResolvers()
        let stderr = ""
        let delay
        child.stderr.on("data", (chunk) => (stderr += chunk))
        child.on("message", (message) => {
          if (message === "ready") ready.resolve()
          else delay = message.delay
        })
        child.on("error", (error) => {
          ready.reject(error)
          finished.reject(error)
        })
        child.on("close", (code) => {
          if (code === 0 && delay !== undefined) finished.resolve(delay)
          else {
            const error = new Error(`Reservation process exited ${code}: ${stderr}`)
            ready.reject(error)
            finished.reject(error)
          }
        })
        return { child, ready: ready.promise, finished: finished.promise }
      })
      await Promise.all(calls.map((call) => call.ready))
      for (const { child } of calls) child.send("start")
      const delays = await Promise.all(calls.map((call) => call.finished))
      assert.deepEqual(
        delays.sort((a, b) => a - b),
        [0, 10_000, 10_000, 10_000, 10_000],
      )

      const resumed = execFileSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          "const { reserveAnalysisStart } = await import(process.argv[1]); console.log(await reserveAnalysisStart(process.argv[2], Number(process.argv[3]), process.argv[4]))",
          module,
          directory,
          String(CLOCK + 9_999),
          kind,
        ],
        { encoding: "utf8" },
      )
      assert.equal(resumed.trim(), "1")
    }
  })
})

describe("startAnalysis()", () => {
  it("coalesces requests while worker starts are limited", async (t) => {
    const directory = path.join(work, "delayed-scheduler")
    mkdirSync(directory)
    const slot = Date.now() + 10_000
    assert.equal(await reserveAnalysisStart(directory, slot - 10_000), 0)
    const children = []
    const realSpawn = childProcess.spawn
    const spawn = t.mock.method(childProcess, "spawn", (...args) => {
      const child = realSpawn(...args)
      children.push(child)
      return child
    })
    syncBuiltinESMExports()
    try {
      await promptly(
        Promise.all(
          Array.from({ length: 12 }, (_, index) =>
            startAnalysis({
              cwd: directory,
              env: process.env,
              dataDirectory: directory,
              args: ["--repository", `octo/demo${Math.floor(index / 3)}`],
            }),
          ),
        ),
        "coalesced submissions",
      )
      assert.ok(Date.now() < slot, "The requests must return before the worker slot opens.")
      assert.ok(spawn.mock.callCount() <= 2, `started ${spawn.mock.callCount()} processes`)
      const log = path.join(directory, "analysis.log")
      assert.ok(!existsSync(log) || readFileSync(log, "utf8") === "")
      await waitFor(
        () => existsSync(log) && readFileSync(log, "utf8").includes("--repository needs --dir"),
        "the queued analysis after the slot opens",
        20_000,
      )
      assert.ok(Date.now() >= slot, "Analysis must wait for the worker slot.")
    } finally {
      for (const child of children) if (child.exitCode === null) child.kill()
      spawn.mock.restore()
      syncBuiltinESMExports()
    }
  })

  it("does not claim or analyze a queue with a superseded worker token", async (t) => {
    const directory = path.join(work, "superseded-worker")
    mkdirSync(directory)
    const key = "a".repeat(64)
    const file = path.join(directory, `analysis-queue-${key}.json`)
    const state = {
      generation: 2,
      host: hostname(),
      pid: process.pid,
      token: "11111111-1111-4111-8111-111111111111",
    }
    writeFileSync(file, JSON.stringify(state))

    const spawn = t.mock.method(childProcess, "spawn", () =>
      assert.fail("A superseded worker must not start analysis."),
    )
    syncBuiltinESMExports()
    let result
    try {
      result = await runQueuedAnalysis(directory, key, "22222222-2222-4222-8222-222222222222", [
        "--repository",
        "octo/demo",
      ])
    } finally {
      spawn.mock.restore()
      syncBuiltinESMExports()
    }

    assert.equal(result, 0)
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), state)
    assert.deepEqual(readdirSync(directory), [path.basename(file)])
  })

  it("starts a worker when a stale queue names an unrelated live process", async () => {
    const root = path.join(work, "unrelated-worker")
    mkdirSync(root)
    const args = ["--repository", "octo/demo"]
    const environmentDigest = createHash("sha256")
      .update(
        JSON.stringify(
          Object.entries(process.env).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        ),
      )
      .digest("hex")
    const key = createHash("sha256")
      .update(JSON.stringify([hostname(), root, args, environmentDigest]))
      .digest("hex")
    let contacted = false
    const responder = createServer((socket) => {
      contacted = true
      socket.on("data", () => socket.end("ok\n"))
    })
    await new Promise((resolve) => responder.listen(0, "127.0.0.1", resolve))
    try {
      writeFileSync(
        path.join(root, `analysis-queue-${key}.json`),
        JSON.stringify({
          generation: 1,
          host: hostname(),
          pid: process.pid,
          token: "11111111-1111-4111-8111-111111111111",
          port: responder.address().port,
        }),
      )
      const launcher = await startAnalysis({
        cwd: root,
        env: process.env,
        dataDirectory: root,
        args,
      })
      assert.notEqual(launcher, true)
      const result = await new Promise((resolve, reject) => {
        launcher.once("error", reject)
        launcher.once("close", resolve)
      })
      assert.equal(contacted, true)
      assert.equal(result, 1)
      assert.match(
        readFileSync(path.join(root, "analysis.log"), "utf8"),
        /--repository needs --dir/,
      )
    } finally {
      await new Promise((resolve) => responder.close(resolve))
    }
  })

  it("rejects a scheduler replaying an old greeting without disclosing the job", async (t) => {
    const directory = path.join(work, "unrelated-scheduler")
    mkdirSync(directory)
    assert.equal(await reserveAnalysisStart(directory, Date.now()), 0)
    const host = createHash("sha256").update(hostname()).digest("hex")
    const token = "11111111-1111-4111-8111-111111111111"
    const staleNonce = "22222222-2222-4222-8222-222222222222"
    const staleProof = createHmac("sha256", token).update(`server ${staleNonce}`).digest("hex")
    const closed = Promise.withResolvers()
    const children = []
    const realSpawn = childProcess.spawn
    const spawn = t.mock.method(childProcess, "spawn", (...args) => {
      const child = realSpawn(...args)
      children.push(child)
      return child
    })
    syncBuiltinESMExports()
    let received = ""
    let receivedJob = false
    const responder = createServer((socket) => {
      socket.on("data", (chunk) => {
        received += chunk.toString()
        for (const line of received.split("\n").filter(Boolean)) {
          try {
            const message = JSON.parse(line)
            if (message.payload) {
              receivedJob = true
              socket.write("queued\n")
            }
          } catch {
            continue
          }
        }
      })
      socket.on("close", closed.resolve)
      socket.write(`${staleNonce} ${staleProof}\n`)
    })
    await new Promise((resolve) => responder.listen(0, "127.0.0.1", resolve))
    try {
      writeFileSync(
        path.join(directory, `analysis-queue-deferred-scheduler-${host}.json`),
        JSON.stringify({
          generation: 1,
          host: hostname(),
          pid: process.pid,
          token,
          port: responder.address().port,
        }),
      )
      const started = await promptly(
        startAnalysis({
          cwd: directory,
          env: { ...process.env, COPILOT_GITHUB_TOKEN: "test-sensitive-credential" },
          dataDirectory: directory,
          args: ["--repository", "octo/demo"],
        }),
        "the replacement scheduler",
      )
      assert.ok(started)
      await promptly(closed.promise, "the unrelated connection to close")
      assert.equal(receivedJob, false)
      assert.ok(received.length > 0, "The client should issue a fresh challenge.")
      assert.equal(children.length, 1)
      const replacement = JSON.parse(
        readFileSync(
          path.join(directory, `analysis-queue-deferred-scheduler-${host}.json`),
          "utf8",
        ),
      )
      assert.equal(replacement.pid, children[0].pid)
      assert.notEqual(replacement.port, responder.address().port)
      assert.notEqual(replacement.token, token)
      const log = path.join(directory, "analysis.log")
      await waitFor(
        () => existsSync(log) && readFileSync(log, "utf8").includes("--repository needs --dir"),
        "the queued analysis after replacing the scheduler",
        20_000,
      )
    } finally {
      for (const child of children) if (child.exitCode === null) child.kill()
      spawn.mock.restore()
      syncBuiltinESMExports()
      await new Promise((resolve) => responder.close(resolve))
    }
  })

  it("keeps a failed worker's private module path out of the analysis log", async (t) => {
    const root = path.join(work, "private-worker-failure")
    mkdirSync(root)
    const originalSpawn = childProcess.spawn
    let closed
    const spawn = t.mock.method(childProcess, "spawn", (command, args, options) => {
      const child = originalSpawn(
        command,
        args.map((value) =>
          value.endsWith("/src/local-learning.mjs")
            ? pathToFileURL(path.join(root, "missing.mjs")).href
            : value,
        ),
        options,
      )
      // The worker can fail before startAnalysis() returns, so listen from the start.
      closed = new Promise((resolve, reject) => {
        child.once("error", reject)
        child.once("close", resolve)
      })
      return child
    })
    syncBuiltinESMExports()
    t.after(() => {
      spawn.mock.restore()
      syncBuiltinESMExports()
    })
    const worker = await startAnalysis({
      cwd: root,
      env: process.env,
      dataDirectory: root,
      args: [],
    })
    worker.ref()
    const code = await closed
    assert.equal(code, 1)
    assert.equal(
      readFileSync(path.join(root, "analysis.log"), "utf8").trim(),
      "Background learning analysis failed.",
    )
  })

  it("runs the analysis on its own and writes what happened to analysis.log", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "replica-learning-analysis-"))
    after(() => rmSync(root, { recursive: true, force: true }))
    const log = path.join(root, "data", "analysis.log")

    const launcher = await startAnalysis({
      cwd: root,
      env: process.env,
      dataDirectory: path.join(root, "data"),
      args: ["--repository", "octo/demo"],
    })
    const finished = new Promise((resolve, reject) => {
      launcher.once("error", reject)
      launcher.once("close", (code, signal) => resolve({ code, signal }))
    })

    const deadline = Date.now() + 10_000
    while (!readFileSync(log, "utf8") && Date.now() < deadline) await setTimeout(50)
    assert.match(readFileSync(log, "utf8"), /--repository needs --dir/)
    assert.deepEqual(await finished, { code: 1, signal: null })
  })
})
