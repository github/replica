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

// ---------- shooting ----------
const { browser, page } = await open({ scale: 3 })
const wait = (ms) => page.waitForTimeout(ms)
const shot = async (name) => {
  await page.screenshot({ path: `${OUT}/${name}.png` })
  console.log("shot", name)
}
const boxes = {}
const box = async (name, loc) => {
  const b = await loc.boundingBox({ timeout: 1500 }).catch(() => null)
  if (b) boxes[name] = { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) }
  fs.writeFileSync(`${OUT}/boxes.json`, JSON.stringify(boxes, null, 1))
}
const moveTo = async (loc, steps = 18) => {
  const b = await loc.boundingBox()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps })
}

// A: Create a spec from the Create page's notes, draft it with Copilot, prototype it.
await page.goto(BASE + "#/create")
await page.locator("#createmsg").waitFor()
await wait(1200)
await page.locator("#createmsg").click()
await page.keyboard.type(
  "Which donors need a follow-up today? A donor CRM for fundraising teams. Overdue first, then due today.",
  { delay: 12 },
)
await wait(300)
await shot("sp-create")
const specBtn = page.locator("button", { hasText: "Start with a spec" }).first()
await box("specBtn", specBtn)
await moveTo(specBtn)
await specBtn.click()
await page.locator("#specmenu").waitFor({ state: "visible" })
await moveTo(page.locator("#docnew"), 10)
await wait(250)
await box("docnew", page.locator("#docnew"))
await shot("sp-menu")
await page.locator("#docnew").click()
await page.locator("#docdraft").waitFor({ state: "visible" })
await wait(900)
await shot("sp-empty")
await box("docdraft", page.locator("#docdraft"))
await box("docsections", page.locator("#docsections"))
await moveTo(page.locator("#docdraft"))
await wait(200)
await shot("sp-empty-hover")
timing.draft = 3000
await page.locator("#docdraft").click()
await wait(700)
await shot("sp-drafting")
await page.locator("#docstatus", { hasText: "Copilot wrote" }).waitFor({ timeout: 8000 })
await wait(900)
await shot("sp-drafted")
await box("docstatus", page.locator("#docstatus"))
// scroll the editor to show more sections
const scroller = await page.evaluate(() => {
  let e = document.getElementById("docsections")
  while (e && e !== document.body) {
    const cs = getComputedStyle(e)
    if (/(auto|scroll)/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 4) return e.id || e.className
    e = e.parentElement
  }
  return "window"
})
console.log("scroller", scroller)
for (const [i, dy] of [[1, 380], [2, 760]]) {
  await page.mouse.move(700, 420)
  await page.mouse.wheel(0, 380)
  await wait(500)
  await shot(`sp-drafted-${i}`)
}
await page.mouse.wheel(0, -2000)
await wait(500)
await box("docproto", page.locator("#docproto"))
await moveTo(page.locator("#docproto"))
await wait(250)
await shot("sp-proto-hover")
timing.plan = 4200
await page.locator("#docproto").click()
await wait(1200)
await shot("sp-proto-steps")
await page.locator("#thread .suggest").first().waitFor({ timeout: 10000 })
await wait(900)
await shot("sp-proto-plan")
await page.goto(BASE + "#/docs")
await page.locator("#doclist .docrow").first().waitFor()
await wait(800)
await shot("sp-list")

// B: Learnings
await page.goto(BASE + "#/learnings")
await page.locator("#lnrun").waitFor()
await wait(1200)
await shot("ln-page")
await box("lnrun", page.locator("#lnrun"))
await moveTo(page.locator("#lnrun"))
await page.locator("#lnrun").click()
await wait(600)
await shot("ln-confirm")
const confirmBtn = page.locator("dialog button", { hasText: "Confirm and run" })
await box("lnconfirm", confirmBtn)
await moveTo(confirmBtn, 10)
timing.learn = 3000
await confirmBtn.click()
await wait(700)
await shot("ln-reading")
await page.locator("#lnstatus", { hasText: "suggested 3" }).waitFor({ timeout: 8000 })
await wait(900)
await shot("ln-suggested")
const acc = page.locator("#lnlist button", { hasText: "Accept" }).first()
await box("lnaccept", acc)
await moveTo(acc)
await wait(200)
await shot("ln-accept-hover")
await acc.click()
await wait(900)
await shot("ln-accepted")
const activeTab = page.locator('[data-s="active"]').first()
await moveTo(activeTab, 10)
await activeTab.click()
await wait(800)
await shot("ln-active")

// C: Agent access (MCP)
await page.goto(BASE + "#/settings/agents")
await page.locator("#mcptokens li").first().waitFor({ timeout: 8000 }).catch(() => {})
await wait(1200)
await shot("mcp-page")
await page.mouse.move(800, 420)
await page.mouse.wheel(0, 420)
await wait(600)
await shot("mcp-setup")
const tabs = page.locator("#mcptabs [role=tab]")
const nt = await tabs.count()
console.log("mcp tabs", nt)
for (let i = 0; i < Math.min(nt, 3); i++) {
  const name = (await tabs.nth(i).textContent()).trim().replace(/\W+/g, "-").toLowerCase()
  await tabs.nth(i).click()
  await wait(500)
  await shot(`mcp-tab-${i}-${name}`)
}
await page.goto(BASE + `#/s/${MCP_SESSION}`)
await page.locator("#thread .via").first().waitFor({ timeout: 8000 }).catch(() => console.log("no via"))
await wait(1500)
await shot("mcp-session")
await box("mcpvia", page.locator("#thread .via").first())
await box("mcpturn", page.locator("#thread .turn.me").first())
await page.evaluate(() => { document.getElementById("thread").scrollTop = 0 })
await wait(600)
await shot("mcp-session-top")
await box("mcpvia-top", page.locator("#thread .via").first())
await box("mcpturn-top", page.locator("#thread .turn.me").first())

await browser.close()
console.log("done")
