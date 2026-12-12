// One Copilot runtime per person. The token arrives only as COPILOT_GITHUB_TOKEN in this
// container's environment (set by that person's Durable Object); it is never logged or returned.
import { createServer } from "node:http"
import { CopilotClient } from "@github/copilot-sdk"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

const token = process.env.COPILOT_GITHUB_TOKEN
// Local agent (replica-local): the same runtime on the person's machine, signed in as their own Copilot login,
// listening only on 127.0.0.1.
const LOCAL = process.env.REPLICA_LOCAL === "1"
// In local mode only the connector that started this runtime may use it: it passes a per-run secret.
import { timingSafeEqual } from "node:crypto"
const LOCAL_KEY = Buffer.from(process.env.REPLICA_LOCAL_KEY ?? "")
if (LOCAL && LOCAL_KEY.length < 32) { console.error("REPLICA_LOCAL_KEY missing"); process.exit(1) }
const localAllowed = (req) => {
  const got = Buffer.from(String(req.headers["x-replica-local-key"] ?? ""))
  return got.length === LOCAL_KEY.length && timingSafeEqual(got, LOCAL_KEY) && !req.headers.origin
}
const PRODUCT_CONTEXT = `Replica is the prototyping tool you are working inside: a team describes a product idea and you build an interactive prototype of it in their repository, with its templates and design system. Replica is never the product being prototyped; never ask which app to replicate.`
const ADVISOR = `${PRODUCT_CONTEXT}
You are GitHub Copilot acting as a trusted prototyping advisor inside Replica, a tool where teams describe a product idea and get a working prototype.
Answer briefly and concretely. Use the four lenses when useful: Product, Engineering, Design, Content.
You cannot read or change any repository in this session. Never claim to have built, run or changed anything.`

const BRIEF = `${PRODUCT_CONTEXT}
You check a prototype brief before Copilot builds it. Reply with ONLY a JSON object, no prose, no code fences:
{"willBuild": string[], "wontTouch": string[], "productPoints": string[], "scopeClear": boolean, "suggestions": [{"ask": string, "options": string[], "pick": number}]}
Each list has at most 5 short items (under 120 characters). willBuild = what the prototype will include.
wontTouch = what it deliberately leaves out. productPoints = questions or risks a product lead would raise.
scopeClear = true only when the brief says who it is for and what they should be able to do.
suggestions: only when the team configuration includes a guardrail asking you to suggest answers. Then, for each open
question in productPoints (at most 3), give 2 or 3 short concrete answers (under 60 characters) and "pick" = the index
of the one you recommend for this brief. Otherwise return "suggestions": [].`

// Build it: Copilot writes the built prototype's first screen as data, never as markup. The preview renders it with
// Primer layouts (public/preview). See ~/.claude/skills/primer-product-layouts for the patterns this follows.
const ICONS = ["graph", "people", "credit-card", "file", "inbox", "package", "calendar", "shield", "gear", "home", "repo",
  "issue-opened", "check-circle", "alert", "clock", "briefcase", "book", "organization", "person", "rocket", "workflow",
  "database", "server", "code", "tag", "law", "heart", "device-mobile", "mail", "globe", "note", "checklist", "trophy",
  "cpu", "table", "project", "star", "bell"]
const STATUS_VARIANTS = ["success", "attention", "danger", "done", "accent", "secondary"]
const KINDS = ["text", "number", "money", "status", "person", "date"]
const SCREEN = `${PRODUCT_CONTEXT}
You are designing the first screen of the prototype described in the brief, as a real product a team would use, in
GitHub's Primer design system. Reply with ONLY a JSON object, no prose, no code fences:
{"app": string, "icon": string, "nav": [{"label": string, "icon": string, "count": number|null}],
 "page": {"title": string, "description": string, "action": string, "secondary": string|null},
 "banner": {"kind": "info"|"warning"|"success", "text": string}|null,
 "metrics": [{"label": string, "value": string, "change": string|null, "trend": "up"|"down"|"flat"|null}],
 "filters": [{"label": string, "count": number|null}],
 "table": {"columns": [{"label": string, "kind": "text"|"number"|"money"|"status"|"person"|"date"}], "rows": string[][], "statuses": {"<status word>": "success"|"attention"|"danger"|"done"|"accent"|"secondary"}},
 "inspector": {"title": string, "items": [{"label": string, "value": string}], "action": string}}
Rules: choose the screen a person in this product opens first on a Monday (usually the main list of the thing they
manage). app = a short invented product name that is not a real company or product. icon and nav icons are one of:
${ICONS.join(", ")}. nav: 4 to 6 items, the first is the current page. page.title is that page's name (1 to 3 words),
action is its one primary action as verb + noun. metrics: 0 to 4 short summary figures for that list, only if useful.
filters: 2 to 4 saved views with counts. table: 4 to 6 columns and 6 to 8 rows of realistic, specific sample data in the
brief's domain and one currency/locale; every row has one value per column; status cells use words that appear in
statuses. inspector describes the first row with 3 to 6 label/value pairs and that record's next action. banner only for
a real condition in the data, otherwise null. Never use people's real names of public figures, placeholder text,
lorem ipsum, kids or savings data unless the brief is about that, or sentences from the brief as labels.`

const str = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "")
const num = (v) => (Number.isFinite(v) && v >= 0 && v < 1e7 ? Math.round(v) : null)
const icon = (v, fallback) => (ICONS.includes(v) ? v : fallback)
function cleanScreen(j) {
  const columns = (Array.isArray(j?.table?.columns) ? j.table.columns : []).slice(0, 6)
    .map((c) => ({ label: str(c?.label, 24), kind: KINDS.includes(c?.kind) ? c.kind : "text" })).filter((c) => c.label)
  const rows = (Array.isArray(j?.table?.rows) ? j.table.rows : []).slice(0, 8)
    .filter((r) => Array.isArray(r)).map((r) => columns.map((_, i) => str(String(r[i] ?? ""), 48)))
  const statuses = {}
  for (const [k, v] of Object.entries(j?.table?.statuses && typeof j.table.statuses === "object" ? j.table.statuses : {}).slice(0, 8)) {
    const key = str(k, 24)
    if (key && STATUS_VARIANTS.includes(v)) statuses[key] = v
  }
  const nav = (Array.isArray(j?.nav) ? j.nav : []).slice(0, 7)
    .map((n) => ({ label: str(n?.label, 24), icon: icon(n?.icon, "note"), count: num(n?.count) })).filter((n) => n.label)
  const screen = {
    app: str(j?.app, 32), icon: icon(j?.icon, "project"), nav,
    page: { title: str(j?.page?.title, 40), description: str(j?.page?.description, 140), action: str(j?.page?.action, 28), secondary: str(j?.page?.secondary, 24) || null },
    banner: j?.banner && ["info", "warning", "success"].includes(j.banner.kind) && str(j.banner.text, 140) ? { kind: j.banner.kind, text: str(j.banner.text, 140) } : null,
    metrics: (Array.isArray(j?.metrics) ? j.metrics : []).slice(0, 4).map((m) => ({ label: str(m?.label, 28), value: str(m?.value, 16), change: str(m?.change, 14) || null, trend: ["up", "down", "flat"].includes(m?.trend) ? m.trend : null })).filter((m) => m.label && m.value),
    filters: (Array.isArray(j?.filters) ? j.filters : []).slice(0, 4).map((f) => ({ label: str(f?.label, 20), count: num(f?.count) })).filter((f) => f.label),
    table: { columns, rows, statuses },
    inspector: j?.inspector ? { title: str(j.inspector.title, 40), action: str(j.inspector.action, 28), items: (Array.isArray(j.inspector.items) ? j.inspector.items : []).slice(0, 6).map((i) => ({ label: str(i?.label, 24), value: str(i?.value, 60) })).filter((i) => i.label && i.value) } : null,
  }
  if (!screen.app || !screen.page.title || nav.length < 2 || columns.length < 2 || rows.length < 2) throw Object.assign(new Error("unreadable"), { status: 502 })
  return screen
}
async function writeScreen(req) {
  const { brief, plan } = await readJson(req)
  if (typeof brief !== "string" || brief.trim().length < 3 || brief.length > 8000) throw Object.assign(new Error("bad-brief"), { status: 400 })
  const willBuild = Array.isArray(plan?.willBuild) ? plan.willBuild.filter((x) => typeof x === "string").slice(0, 5).join("; ").slice(0, 800) : ""
  const session = await (await client()).createSession({
    model: "auto", availableTools: [], systemMessage: { mode: "replace", content: SCREEN },
    onPermissionRequest: () => ({ kind: "denied-no-approval-rule-and-could-not-request-from-user" }),
  })
  try {
    const reply = await session.sendAndWait({ prompt: `Brief:\n<<<\n${brief}\n>>>\nAgreed scope: ${willBuild || "(none)"}` }, 90_000)
    const text = String(reply?.data?.content ?? "")
    return cleanScreen(JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)))
  } catch (error) {
    if (error?.status) throw error
    throw Object.assign(new Error("unreadable"), { status: 502 })
  } finally { await session.disconnect().catch(() => {}) }
}

let clientPromise
function client() {
  clientPromise ??= (async () => {
    if (!token && !LOCAL) throw Object.assign(new Error("no-token"), { status: 401 })
    const c = new CopilotClient(LOCAL
      ? { mode: "empty", logLevel: "error", useLoggedInUser: true, baseDirectory: mkdtempSync(path.join(tmpdir(), "replica-local-")) }
      : { mode: "empty", logLevel: "error", gitHubToken: token, useLoggedInUser: false, baseDirectory: mkdtempSync(path.join(tmpdir(), "copilot-")) })
    await c.start()
    const auth = await c.getAuthStatus()
    if (!auth?.isAuthenticated) {
      await c.stop().catch(() => {})
      throw Object.assign(new Error("no-copilot"), { status: 403 })
    }
    return c
  })().catch((error) => { clientPromise = undefined; throw error })
  return clientPromise
}

// Connect's "Check Copilot" step: signed in, and the seat can see models. listModels makes no model call, so it costs nothing.
async function checkCopilot() {
  let c
  try { c = await client() } catch (error) { return { ok: false, reason: error?.message === "no-copilot" ? "no-copilot" : "unavailable" } }
  try {
    const models = await c.listModels()
    return models.length ? { ok: true, models: models.length } : { ok: false, reason: "no-copilot" }
  } catch { return { ok: false, reason: "no-copilot" } }
}

const conversations = new Map() // id -> session, newest last
async function conversation(id) {
  const existing = conversations.get(id)
  if (existing) { conversations.delete(id); conversations.set(id, existing); return { session: existing, fresh: false } }
  const session = await (await client()).createSession({
    model: "auto", streaming: true, availableTools: [],
    systemMessage: { mode: "replace", content: ADVISOR },
    onPermissionRequest: () => ({ kind: "denied-no-approval-rule-and-could-not-request-from-user" }),
  })
  conversations.set(id, session)
  while (conversations.size > 5) {
    const [oldId, old] = conversations.entries().next().value
    conversations.delete(oldId)
    await old.disconnect().catch(() => {})
  }
  return { session, fresh: true }
}

// When a container restarts, the conversation is rebuilt from the history the Durable Object keeps.
function primed(history, message) {
  const lines = (Array.isArray(history) ? history : []).slice(-20)
    .filter((h) => (h?.role === "user" || h?.role === "copilot") && typeof h.text === "string")
    .map((h) => `${h.role === "user" ? "Person" : "Copilot"}: ${h.text.slice(0, 2000)}`)
  return lines.length ? `Earlier in this conversation:\n${lines.join("\n\n")}\n\nNow the person says:\n${message}` : message
}

function readJson(req, limit = 32_000) {
  return new Promise((ok, no) => {
    let s = ""
    req.on("data", (d) => { s += d; if (s.length > limit) { no(Object.assign(new Error("too-large"), { status: 413 })); req.destroy() } })
    req.on("end", () => { try { ok(JSON.parse(s || "{}")) } catch { no(Object.assign(new Error("bad-json"), { status: 400 })) } })
    req.on("error", no)
  })
}

async function streamChat(req, res) {
  const { conversationId, message, history } = await readJson(req)
  if (typeof conversationId !== "string" || !/^[\w-]{8,64}$/.test(conversationId)) throw Object.assign(new Error("bad-conversation"), { status: 400 })
  if (typeof message !== "string" || !message.trim() || message.length > 4000) throw Object.assign(new Error("bad-message"), { status: 400 })
  const { session, fresh } = await conversation(conversationId)
  const prompt = fresh ? primed(history, message) : message
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" })
  const write = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  await new Promise((resolve) => {
    const timer = setTimeout(() => { write("error", { code: "timeout" }); finish() }, 120_000)
    const offs = [
      session.on("assistant.message_delta", (e) => write("delta", { text: e.data.deltaContent })),
      session.on("session.error", () => { write("error", { code: "copilot" }); finish() }),
      session.on("session.idle", () => { write("done", {}); finish() }),
    ]
    function finish() { clearTimeout(timer); offs.forEach((off) => off?.()); resolve() }
    session.send({ prompt }).catch(() => { write("error", { code: "copilot" }); finish() })
  })
  res.end()
}

function cleanSuggestions(value) {
  if (!Array.isArray(value)) return []
  return value.slice(0, 3).flatMap((item) => {
    const ask = typeof item?.ask === "string" ? item.ask.trim().slice(0, 120) : ""
    const options = Array.isArray(item?.options) ? item.options.filter((o) => typeof o === "string" && o.trim()).slice(0, 3).map((o) => o.trim().slice(0, 60)) : []
    if (!ask || options.length < 2) return []
    const pick = Number.isInteger(item.pick) && item.pick >= 0 && item.pick < options.length ? item.pick : 0
    return [{ ask, options, pick }]
  })
}
function cleanList(value) {
  return Array.isArray(value) ? value.filter((v) => typeof v === "string" && v.trim()).map((v) => v.trim().slice(0, 160)).slice(0, 5) : []
}

// PRDs: Copilot drafts the sections a person hasn't written yet (or rewrites one), from their notes and uploaded text.
const PRD_SYSTEM = `${PRODUCT_CONTEXT}
You help a product team write a PRD for something they want to prototype. Reply with ONLY a JSON object, no prose, no code fences:
{"sections": {"<key>": "<markdown>"}}
Write only the section keys you are asked for. Each section is short, specific Markdown (bullets welcome, no headings),
under 1200 characters, grounded in the notes and the sections already written. Never invent customer quotes, numbers or
research; where evidence is missing, write it as an open question. Plain words, no marketing language.`
async function draftPrd(req) {
  const { title, source, sections, only, template, team } = await readJson(req, 64_000)
  const defs = Array.isArray(template) ? template.filter((t) => t && typeof t.key === "string" && typeof t.title === "string").slice(0, 12) : []
  if (!defs.length) throw Object.assign(new Error("bad-template"), { status: 400 })
  const written = sections && typeof sections === "object" ? sections : {}
  const wanted = (only ? defs.filter((d) => d.key === only) : defs.filter((d) => !String(written[d.key] ?? "").trim())).map((d) => d.key)
  if (!wanted.length) return { sections: {} }
  const have = defs.filter((d) => String(written[d.key] ?? "").trim()).map((d) => `## ${d.title}\n${String(written[d.key]).slice(0, 2000)}`).join("\n\n")
  const asks = defs.filter((d) => wanted.includes(d.key)).map((d) => `- ${d.key}: ${d.title}. ${String(d.hint ?? "")}${only ? " (rewrite this section, improving what is there)" : ""}`).join("\n")
  const prompt = `PRD title: ${String(title ?? "").slice(0, 120)}\n\nNotes and uploaded text:\n<<<\n${String(source ?? "").slice(0, 8000) || "(none)"}\n>>>\n\nSections already written:\n<<<\n${have || "(none)"}\n>>>\n\nTeam guidance:\n${String(team ?? "").slice(0, 2400)}\n\nWrite these sections:\n${asks}`
  const session = await (await client()).createSession({
    model: "auto", availableTools: [], systemMessage: { mode: "replace", content: PRD_SYSTEM },
    onPermissionRequest: () => ({ kind: "denied-no-approval-rule-and-could-not-request-from-user" }),
  })
  try {
    const reply = await session.sendAndWait({ prompt: prompt.slice(0, 24000) }, 120_000)
    const text = String(reply?.data?.content ?? "")
    const json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1))
    const out = {}
    for (const key of wanted) if (typeof json?.sections?.[key] === "string" && json.sections[key].trim()) out[key] = json.sections[key].trim().slice(0, 2000)
    if (!Object.keys(out).length) throw Object.assign(new Error("unreadable"), { status: 502 })
    return { sections: out }
  } catch (error) {
    if (error?.status) throw error
    throw Object.assign(new Error("unreadable"), { status: 502 })
  } finally { await session.disconnect().catch(() => {}) }
}

// Learnings: Copilot reads what a person has asked for across their prototypes and proposes reusable guidance.
// It only proposes; a person accepts, edits or rejects each one. Every proposal must cite the requests it came from.
const LEARN_SYSTEM = `${PRODUCT_CONTEXT}
You find learnings: recurring preferences, standards or corrections in what one person asked Copilot for while prototyping.
A learning is guidance that should shape the next prototype (for example "Use realistic UK accounting sample data" or "Always design the empty state first").
Ignore one-off product ideas; keep what would apply again. Never invent evidence.
Reply with ONLY a JSON object, no prose, no code fences:
{"categorized": number, "suggestions": [{"title": string, "guidance": string, "theme": "Product"|"Engineering"|"Design"|"Content", "sources": string[]}]}
categorized = how many requests matched any theme. At most 5 suggestions; title under 80 characters; guidance one or two sentences under 280 characters.
sources = the ids of the requests that show it (from the list). Skip anything that duplicates an existing learning.`
async function findLearnings(req) {
  const { evidence, existing } = await readJson(req, 64_000)
  const items = Array.isArray(evidence) ? evidence.filter((e) => e && typeof e.id === "string" && typeof e.text === "string").slice(0, 60) : []
  if (!items.length) return { analyzed: 0, categorized: 0, suggestions: [] }
  const known = Array.isArray(existing) ? existing.filter((t) => typeof t === "string").slice(0, 60) : []
  const prompt = `Requests (id: text):\n${items.map((e) => `${e.id}: ${e.text.slice(0, 400).replace(/\s+/g, " ")}`).join("\n")}\n\nExisting learnings (don't repeat):\n${known.map((t) => `- ${t.slice(0, 120)}`).join("\n") || "(none)"}`
  const session = await (await client()).createSession({
    model: "auto", availableTools: [], systemMessage: { mode: "replace", content: LEARN_SYSTEM },
    onPermissionRequest: () => ({ kind: "denied-no-approval-rule-and-could-not-request-from-user" }),
  })
  try {
    const reply = await session.sendAndWait({ prompt: prompt.slice(0, 30000) }, 120_000)
    const text = String(reply?.data?.content ?? "")
    const json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1))
    const ids = new Set(items.map((e) => e.id))
    const suggestions = (Array.isArray(json?.suggestions) ? json.suggestions : []).map((x) => ({
      title: String(x?.title ?? "").trim().slice(0, 80), guidance: String(x?.guidance ?? "").trim().slice(0, 280),
      theme: ["Product", "Engineering", "Design", "Content"].includes(x?.theme) ? x.theme : "Product",
      sources: (Array.isArray(x?.sources) ? x.sources : []).filter((id) => ids.has(id)).slice(0, 12),
    })).filter((x) => x.title && x.guidance && x.sources.length).slice(0, 5)
    const categorized = Math.max(0, Math.min(items.length, Number.isFinite(json?.categorized) ? Math.round(json.categorized) : 0))
    return { analyzed: items.length, categorized, suggestions }
  } catch (error) {
    if (error?.status) throw error
    throw Object.assign(new Error("unreadable"), { status: 502 })
  } finally { await session.disconnect().catch(() => {}) }
}

async function checkBrief(req) {
  const { brief, lenses } = await readJson(req)
  if (typeof brief !== "string" || brief.trim().length < 3 || brief.length > 9000) throw Object.assign(new Error("bad-brief"), { status: 400 })
  const session = await (await client()).createSession({
    model: "auto", availableTools: [], systemMessage: { mode: "replace", content: BRIEF },
    onPermissionRequest: () => ({ kind: "denied-no-approval-rule-and-could-not-request-from-user" }),
  })
  try {
    const reply = await session.sendAndWait({ prompt: `Lenses to emphasise: ${Array.isArray(lenses) ? lenses.filter((l) => typeof l === "string").slice(0, 4).join(", ") : "Product"}\n\nBrief:\n<<<\n${brief}\n>>>` }, 90_000)
    const text = String(reply?.data?.content ?? "")
    const json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1))
    return { willBuild: cleanList(json.willBuild), wontTouch: cleanList(json.wontTouch),
      productPoints: cleanList(json.productPoints), scopeClear: json.scopeClear === true, suggestions: cleanSuggestions(json.suggestions) }
  } catch (error) {
    if (error?.status) throw error
    throw Object.assign(new Error("unreadable"), { status: 502 })
  } finally { await session.disconnect().catch(() => {}) }
}

createServer(async (req, res) => {
  const send = (status, value) => { if (!res.headersSent) res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(value)) }
  if (LOCAL && !localAllowed(req)) return send(403, { error: "forbidden" })
  try {
    if (req.method === "GET" && req.url === "/health") { await client(); return send(200, { ok: true }) }
    if (req.method === "GET" && req.url === "/check") return send(200, await checkCopilot())
    if (req.method === "POST" && req.url === "/chat") return await streamChat(req, res)
    if (req.method === "POST" && req.url === "/brief") return send(200, await checkBrief(req))
    if (req.method === "POST" && req.url === "/screen") return send(200, await writeScreen(req))
    if (req.method === "POST" && req.url === "/prd") return send(200, await draftPrd(req))
    if (req.method === "POST" && req.url === "/learn") return send(200, await findLearnings(req))
    send(404, { error: "not-found" })
  } catch (error) {
    console.error("request failed:", error?.message === "no-token" ? "no-token" : error?.name ?? "error")
    send(error?.status ?? 500, { error: error?.status ? error.message : "failed" })
  }
}).listen(Number(process.env.PORT) || 8080, LOCAL ? "127.0.0.1" : undefined, () => console.log(`copilot ${LOCAL ? "local agent" : "seat"} on :${Number(process.env.PORT) || 8080}`))
