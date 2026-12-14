// Social clips: Create a spec, Learnings and Agent access (MCP), recorded from the real copilot-poc frontend served
// locally inside Playwright. Every api/* call is answered in the browser with the sample data below; nothing leaves
// the machine, nobody signs in. Real clicks and key presses. 3840x2160 shots (1280x720 at scale 3).
import fs from "node:fs"
import { open, extra, timing, BASE } from "./harness.mjs"
import { plan, BRIEF } from "./data.mjs"

const OUT = process.env.OUT || "out"
fs.mkdirSync(OUT, { recursive: true })
const NOW = Date.UTC(2026, 11, 12, 15)
const DAY = 86_400_000

// ---------- sample specs ----------
const DRAFT = {
  overview:
    "A Follow-ups tab in Pactora that shows fundraising coordinators which donors need a follow-up today, overdue first.",
  problem:
    "Coordinators open the whole donor list to find who is overdue. Thank-you calls slip, and donors notice.",
  users: "Fundraising coordinators planning the day's calls and emails, and the managers who check the team's follow-up rate.",
  goals: "Find today's follow-ups in under 10 seconds. Fewer missed follow-ups each week.",
  nongoals: "No email sending, no reminders and no editing of donor records in this version.",
  requirements:
    "Must: overdue first, then due today; donor, last gift, due date, owner and status. Nice to have: filter by owner.",
  experience: "A Follow-ups tab with the overdue count on it, a donor table and a donor detail pane.",
  content: 'Plain labels: Overdue, Due today. Empty state: "No follow-ups today."',
  risks: "Does every team define overdue the same way? Do owners need to reassign follow-ups?",
}
const docs = {
  "spec-donor-detail-01": {
    id: "spec-donor-detail-01", kind: "upload", title: "Donor detail pane", project: "Pactora",
    sections: { overview: "A side pane with a donor's gifts, contact history and next step." }, source: "",
    updatedAt: NOW - 3 * DAY, archived: false, reviews: [],
  },
  "spec-gift-receipts-02": {
    id: "spec-gift-receipts-02", kind: "prd", title: "Gift receipts", project: "",
    sections: { overview: "Send a receipt the day a gift arrives." }, source: "",
    updatedAt: NOW - 9 * DAY, archived: false, reviews: [],
  },
}
let docN = 0
extra.push([/^api\/docs\/([\w-]+)\/draft$/, async (method, body, m) => {
  await new Promise((r) => setTimeout(r, timing.draft ?? 3000))
  const d = docs[m[1]]
  for (const [k, v] of Object.entries(DRAFT)) if (!(d.sections[k] ?? "").trim()) d.sections[k] = v
  d.updatedAt = NOW
  return d
}])
extra.push([/^api\/docs\/([\w-]+)$/, async (method, body, m) => {
  const d = docs[m[1]]
  if (!d) return { error: "not_found" }
  if (method === "POST") Object.assign(d, body, { updatedAt: NOW })
  return d
}])
extra.push([/^api\/docs$/, async (method, body) => {
  if (method === "POST") {
    const id = `spec-pactora-follow-${String(++docN).padStart(2, "0")}`
    docs[id] = { id, project: "Pactora", sections: {}, archived: false, reviews: [], updatedAt: NOW, ...body }
    return { id }
  }
  return { docs: Object.values(docs).sort((a, b) => b.updatedAt - a.updatedAt) }
}])

// ---------- sample learnings ----------
const activity = {}
for (let t = Date.UTC(2026, 8, 1); t <= NOW; t += DAY) {
  const d = new Date(t)
  const wd = d.getUTCDay()
  if (wd === 0 || wd === 6) continue
  const k = d.toISOString().slice(0, 10)
  const v = ((d.getUTCDate() * 7 + d.getUTCMonth() * 3) % 9)
  if (v < 2) continue
  activity[k] = { analyzed: v + 3, categorized: Math.max(1, v - 1), suggestions: v % 3 }
}
const src = (title, i) => ({ session: `d9c04d7f-0000-4000-8000-00000000000${i}`, title })
const learnings = [
  { id: "learn-breathing-01", status: "active", theme: "Layout", title: "Give cards breathing room",
    guidance: "Leave space between cards and sections. Avoid dense grids on a first screen.",
    sources: [src("Pactora follow-ups", 1), src("Gift receipts", 2), src("Volunteer rota", 3)] },
  { id: "learn-plainlabels-02", status: "active", theme: "Content", title: "Use the team's own words",
    guidance: "Label things the way coordinators say them: Overdue and Due today, not SLA breach.",
    sources: [src("Pactora follow-ups", 1), src("Donor detail pane", 4)] },
]
const fresh = [
  { id: "learn-countontab-03", status: "suggested", theme: "Content", title: "Put the number people check on the tab",
    guidance: "When people come for a count, show it on the tab or heading, not only inside the list.",
    sources: [src("Pactora follow-ups", 1), src("Gift receipts", 2)] },
  { id: "learn-overduefirst-04", status: "suggested", theme: "Ordering", title: "Lead with what's overdue",
    guidance: "Sort work that is late before work that is due today, and say how many of each.",
    sources: [src("Pactora follow-ups", 1), src("Volunteer rota", 3)] },
  { id: "learn-viewonly-05", status: "suggested", theme: "Scope", title: "Start view-only",
    guidance: "Keep a first prototype view-only unless the brief asks for editing.",
    sources: [src("Pactora follow-ups", 1), src("Donor detail pane", 4), src("Gift receipts", 2)] },
]
extra.push([/^api\/learnings\/run$/, async () => {
  await new Promise((r) => setTimeout(r, timing.learn ?? 3000))
  learnings.push(...fresh.map((l) => ({ ...l })))
  activity["2026-12-12"] = { analyzed: 14, categorized: 6, suggestions: 3 }
  return { learnings, activity, analyzed: 14, added: 3 }
}])
extra.push([/^api\/learnings\/([\w-]+)$/, async (method, body, m) => {
  const l = learnings.find((x) => x.id === m[1])
  Object.assign(l, body)
  return l
}])
extra.push([/^api\/learnings$/, async () => ({ learnings, activity })])
extra.push([/^api\/memories$/, async (method, body) =>
  method === "POST" ? { id: "mem-sample-01", repo: body.repo, text: body.text, topics: body.topics, savedAt: NOW, expires: NOW + 90 * DAY } : undefined])

// ---------- sample agent tokens and an agent's message ----------
extra.push([/^api\/agent-tokens$/, async () => ({
  url: "https://replica.agentsandhumans.ai/copilot/mcp",
  tokens: [
    { id: "tok-claude-01", name: "Claude Code", created: NOW - 6 * DAY, expires: NOW + 84 * DAY, lastUsed: NOW - 2 * 3600_000 },
    { id: "tok-codex-02", name: "Codex", created: NOW - 2 * DAY, expires: NOW + 88 * DAY, lastUsed: NOW - DAY },
  ],
})])
const MCP_SESSION = "d9c04d7f-0000-4000-8000-0000000000a1"
extra.push([new RegExp(`^api/sessions/${MCP_SESSION}$`), async () => ({
  id: MCP_SESSION, title: "Pactora follow-ups", template: "issue-tracker", updatedAt: NOW,
  messages: [
    { role: "user", text: BRIEF, via: "Claude Code" },
    { role: "assistant", plan, lenses: ["product"], ms: 2400, agent: "cloud" },
  ],
})])

// ---------- sample memories: saved ones, then three Copilot suggests from the spec ----------
const mem = (id, text, topics, source, title, status = "saved", days = 0) => ({
  id, repo: "github/prototype", text, topics, source,
  from: { id: source === "manual" ? null : source === "spec" ? "spec-pactora-follow-01" : "s-pactora01", title }, status,
  createdAt: NOW - days * DAY, expiresAt: NOW + (90 - days) * DAY,
})
const memories = [
  mem("m04pactora4", "Donor and gift lists use the Primer DataTable.", ["design system", "tables"], "spec", "Pactora PRD", "saved", 3),
  mem("m05pactora5", "Gift amounts show whole dollars with the currency sign.", ["content", "gifts"], "spec", "Pactora PRD", "saved", 3),
  mem("m07pactora7", "Reports stay out of scope for the first version.", ["scope"], "spec", "Pactora PRD", "saved", 3),
  mem("m08pactora8", "Sample donors only: never real donor records in a prototype.", ["data", "privacy"], "manual", "added by you", "saved", 5),
]
const suggested = [
  mem("m11follow1", "Overdue follow-ups sort first, then the ones due today.", ["follow-ups", "sorting"], "spec", "Pactora follow-ups", "suggested"),
  mem("m12follow2", "Say follow-up, not touchpoint: it's the word fundraisers use.", ["content", "follow-ups"], "spec", "Pactora follow-ups", "suggested"),
  mem("m13follow3", "The first version is view-only: no email sending or record edits.", ["scope", "follow-ups"], "spec", "Pactora follow-ups", "suggested"),
]
docs["spec-pactora-follow-01"] = {
  id: "spec-pactora-follow-01", kind: "prd", title: "Pactora follow-ups", project: "Pactora",
  sections: { ...DRAFT }, source: "", updatedAt: NOW, archived: false, reviews: [],
}
extra.unshift([/^api\/memories\/suggest$/, async () => {
  await new Promise((r) => setTimeout(r, timing.suggest ?? 2500))
  memories.unshift(...suggested.map((m) => ({ ...m })))
  return { memories, added: 3 }
}])
extra.unshift([/^api\/memories\/(?!suggest$)([\w-]+)$/, async (method, body, m) => {
  const x = memories.find((y) => y.id === m[1])
  Object.assign(x, body)
  return x
}])
extra.unshift([/^api\/memories$/, async (method) => (method === "GET" ? { memories, scope: "private" } : undefined)])

// ---------- shooting ----------
const { browser, page } = await open({ scale: 3 })
const wait = (ms) => page.waitForTimeout(ms)
const shot = async (name) => { await page.screenshot({ path: `${OUT}/${name}.png` }); console.log("shot", name) }
const boxes = JSON.parse(fs.existsSync(`${OUT}/boxes.json`) ? fs.readFileSync(`${OUT}/boxes.json`, "utf8") : "{}")
const box = async (name, loc) => {
  const b = await loc.boundingBox({ timeout: 1500 }).catch(() => null)
  if (b) boxes[name] = { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) }
  fs.writeFileSync(`${OUT}/boxes.json`, JSON.stringify(boxes, null, 1))
}
const moveTo = async (loc, steps = 18) => {
  const b = await loc.boundingBox()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps })
}

// B2: Learnings, the suggestions list in view
await page.goto(BASE + "#/learnings")
await page.locator("#lnrun").waitFor()
await wait(1000)
await page.locator("#lnrun").click()
await wait(400)
timing.learn = 1500
await page.locator("dialog button", { hasText: "Confirm and run" }).click()
await page.locator("#lnstatus", { hasText: "suggested 3" }).waitFor({ timeout: 8000 })
await wait(600)
await page.mouse.move(700, 420)
await page.mouse.wheel(0, 520)
await wait(700)
await shot("ln-list")
const acc = page.locator("#lnlist button", { hasText: "Accept" }).first()
await box("lnaccept-s", acc)
await box("lnlist-s", page.locator("#lnlist"))
await moveTo(acc)
await wait(250)
await shot("ln-list-hover")
await acc.click()
await wait(900)
await shot("ln-list-accepted")

// D: Suggest memories from the spec, then save one in the Memories tab
await page.goto(BASE + "#/docs")
await page.locator("#doclist .docrow").first().waitFor()
await wait(900)
await shot("mem-docs")
const sm = page.locator("#doclist button", { hasText: "Suggest memories" }).first()
await box("memsuggest", sm)
await moveTo(sm)
await wait(250)
await shot("mem-docs-hover")
await sm.click()
await wait(600)
await shot("mem-confirm")
const go = page.locator("dialog button", { hasText: "Suggest memories" })
await box("memconfirm", go)
await moveTo(go, 10)
timing.suggest = 2500
await go.click()
await wait(500)
await shot("mem-looking")
await page.waitForTimeout(2600)
await shot("mem-toast")
await page.goto(BASE + `#/s/${MCP_SESSION}`)
await page.locator("#thread .turn").first().waitFor({ timeout: 8000 })
await wait(1000)
await page.click("#tabmemories", { force: true })
await wait(2000)
await shot("mem-panel")
const listBtn = page.locator("#memoriespanel .mview button", { hasText: "List" })
if (await listBtn.count()) { await listBtn.click(); await wait(900) }
await shot("mem-list")
const save = page.locator("#memoriespanel button", { hasText: "Save to memory" }).first()
await box("memsave", save)
await box("mempanel", page.locator("#memoriespanel"))
await moveTo(save)
await wait(250)
await shot("mem-save-hover")
await save.click()
await wait(900)
await shot("mem-saved")
await browser.close()
console.log("done")
