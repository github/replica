#!/usr/bin/env node
// replica-local: the Local agent connector for Replica × Agents and Humans.
//
// It runs GitHub Copilot on this machine, signed in as your own Copilot login, and does the Copilot work for your
// Replica conversations when your agent is set to Local. It only makes outgoing requests: it asks Replica for work
// (a long poll) and posts the results back. It accepts only Replica's five Copilot steps (plan check, chat answer,
// screen, PRD draft, learnings, availability check), never runs commands, and talks only to Replica and to 127.0.0.1.
//
//   export REPLICA_TOKEN=rlc_…            # Settings → Copilot connection → Local agent → Create connector token
//   npm install --prefix container        # once, from the copilot-poc folder
//   node connector/replica-local.mjs
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import path from "node:path"
import net from "node:net"
import { randomBytes } from "node:crypto"

const BASE = (process.env.REPLICA_URL ?? "https://replica.agentsandhumans.ai/copilot").replace(/\/+$/, "")
const TOKEN = process.env.REPLICA_TOKEN ?? ""
const STEPS = new Set(["/brief", "/chat", "/screen", "/prd", "/check", "/learn"])
const say = (line) => console.log(`[replica-local] ${line}`)

if (!/^rlc_[A-Za-z0-9-]{1,39}_[0-9a-f]{64}$/.test(TOKEN)) {
  say("Set REPLICA_TOKEN to a connector token (rlc_…) from Replica: Settings → Copilot connection → Local agent → Create connector token. MCP tokens (rpk_…) don't work here.")
  process.exit(1)
}
if (!/^https:\/\/|^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(`${BASE}/`)) {
  say("REPLICA_URL must be https (or a local http address for testing).")
  process.exit(1)
}

// A free port on 127.0.0.1 for the Copilot runtime.
const port = await new Promise((resolve, reject) => {
  const srv = net.createServer().once("error", reject).listen(0, "127.0.0.1", () => { const p = srv.address().port; srv.close(() => resolve(p)) })
})
const KEY = randomBytes(32).toString("hex") // only this connector can use the runtime it starts
const keyed = { "x-replica-local-key": KEY }
const runtimePath = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "container", "server.mjs")
const runtime = spawn(process.execPath, [runtimePath], { env: { ...process.env, REPLICA_LOCAL: "1", REPLICA_LOCAL_KEY: KEY, PORT: String(port), REPLICA_TOKEN: "" }, stdio: ["ignore", "ignore", "inherit"] })
runtime.on("exit", (code) => { say(`The Copilot runtime stopped (${code ?? "signal"}). Exiting.`); process.exit(1) })
const stop = () => { runtime.kill(); process.exit(0) }
process.on("SIGINT", stop); process.on("SIGTERM", stop)

const local = `http://127.0.0.1:${port}`
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
for (let i = 0; ; i++) {
  const r = await fetch(`${local}/health`, { headers: keyed }).catch(() => null)
  if (r?.ok) break
  if (r && r.status !== 404) {
    const body = await r.json().catch(() => ({}))
    say(body.error === "no-copilot" ? "This machine's GitHub login doesn't have Copilot. Run `copilot` once and sign in with an account that has a Copilot seat." : `Copilot didn't start (${body.error ?? r.status}). Run \`copilot\` once and sign in, then try again.`)
    stop()
  }
  if (i > 60) { say("The Copilot runtime didn't start. Did you run `npm install --prefix container`?"); stop() }
  await wait(1000)
}
say(`Copilot is running on this machine. Connected to ${BASE}.`)
say("In Replica, choose Local agent under Copilot connection. Copilot work for your conversations now happens here. Ctrl+C to stop.")

const auth = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", "user-agent": "replica-local/0.1" }
async function run(job) {
  const started = Date.now()
  let result
  if (!STEPS.has(job.path) || !["GET", "POST"].includes(job.method)) result = { status: 400, contentType: "application/json", body: JSON.stringify({ error: "unsupported-step" }) }
  else {
    const r = await fetch(`${local}${job.path}`, { method: job.method, headers: job.method === "POST" ? { ...keyed, "content-type": "application/json" } : keyed, body: job.method === "POST" ? job.body : undefined }).catch(() => null)
    result = r ? { status: r.status, contentType: (r.headers.get("content-type") ?? "").startsWith("text/event-stream") ? "text/event-stream" : "application/json", body: await r.text() }
      : { status: 502, contentType: "application/json", body: JSON.stringify({ error: "failed" }) }
  }
  await fetch(`${BASE}/local/result`, { method: "POST", headers: auth, body: JSON.stringify({ id: job.id, ...result }) }).catch(() => null)
  say(`${job.path.slice(1)} → ${result.status} in ${((Date.now() - started) / 1000).toFixed(1)}s`)
}

let backoff = 1000
for (;;) {
  const r = await fetch(`${BASE}/local/poll`, { method: "POST", headers: auth, body: "{}" }).catch(() => null)
  if (!r) { await wait(backoff); backoff = Math.min(backoff * 2, 30_000); continue }
  backoff = 1000
  if (r.status === 401) { say("Replica refused the connector token: it may be replaced, revoked or expired, or you're signed out of Replica. Sign in there, then restart."); stop() }
  if (r.status === 204) continue
  if (!r.ok) { await wait(5000); continue }
  const job = await r.json().catch(() => null)
  if (job?.id) run(job) // in parallel, so one long step doesn't block the next
}
