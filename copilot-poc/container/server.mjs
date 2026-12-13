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
if (LOCAL && LOCAL_KEY.length < 32) {
  console.error("REPLICA_LOCAL_KEY missing")
  process.exit(1)
}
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
const ICONS = [
  "graph",
  "people",
  "credit-card",
  "file",
  "inbox",
  "package",
  "calendar",
  "shield",
  "gear",
  "home",
  "repo",
  "issue-opened",
  "check-circle",
  "alert",
  "clock",
  "briefcase",
  "book",
  "organization",
  "person",
  "rocket",
  "workflow",
  "database",
  "server",
  "code",
  "tag",
  "law",
  "heart",
  "device-mobile",
  "mail",
  "globe",
  "note",
  "checklist",
  "trophy",
  "cpu",
  "table",
  "project",
  "star",
  "bell",
]
const STATUS_VARIANTS = ["success", "attention", "danger", "done", "accent", "secondary"]
const KINDS = ["text", "number", "money", "status", "person", "date"]
const SCREEN = `${PRODUCT_CONTEXT}
You are designing the first screen of the prototype described in the brief, as a real product a team would use, in
GitHub's Primer design system. Reply with ONLY a JSON object, no prose, no code fences:
{"app": string, "icon": string, "nav": [{"label": string, "icon": string, "count": number|null}],
 "page": {"title": string, "description": string, "action": string, "secondary": string|null},
 "banner": {"kind": "info"|"warning"|"success", "text": string}|null,
 "metrics": [{"label": string, "value": string, "change": string|null, "trend": "up"|"down"|"flat"|null}],
 "charts": [{"type": "donut"|"bar"|"stacked"|"line", "title": string, "summary": string, "unit": string|null, "labels": string[], "series": [{"name": string, "values": number[]}]}],
 "filters": [{"label": string, "count": number|null}],
 "table": {"columns": [{"label": string, "kind": "text"|"number"|"money"|"status"|"person"|"date"}], "rows": string[][], "statuses": {"<status word>": "success"|"attention"|"danger"|"done"|"accent"|"secondary"}},
 "inspector": {"title": string, "items": [{"label": string, "value": string}], "action": string}}
Rules: choose the screen a person in this product opens first on a Monday (usually the main list of the thing they
manage). app = a short invented product name that is not a real company or product. icon and nav icons are one of:
${ICONS.join(", ")}. nav: 4 to 6 items, the first is the current page. page.title is that page's name (1 to 3 words),
action is its one primary action as verb + noun. metrics: 0 to 4 short summary figures for that list, only if useful.
filters: 2 to 4 saved views with counts. table: 4 to 6 columns and 6 to 8 rows of realistic, specific sample data in the
brief's domain and one currency/locale; every row has one value per column; status cells use words that appear in
statuses. charts: only when the brief is about a dashboard, analytics, monitoring, reporting or
trends, otherwise []. 1 to 4 charts, each answering one question: donut for parts of a whole (1 series, 2 to 5 labels),
bar for comparing categories (3 to 8 labels, 1 to 3 series), stacked for composition across categories (3 to 8 labels,
2 to 3 series), line for change over time (6 to 12 time labels, 1 to 2 series). summary is the one-sentence takeaway a
reader should get (with the key number), not a description of the chart. unit is "%", a currency symbol, a short unit
word, or null. values are plain non-negative numbers consistent with the table and metrics. inspector describes the first row with 3 to 6 label/value pairs and that record's next action. banner only for
a real condition in the data, otherwise null. Never use people's real names of public figures, placeholder text,
lorem ipsum, kids or savings data unless the brief is about that, or sentences from the brief as labels.`

const str = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "")
const num = (v) => (Number.isFinite(v) && v >= 0 && v < 1e7 ? Math.round(v) : null)
const icon = (v, fallback) => (ICONS.includes(v) ? v : fallback)
const CHART_TYPES = ["donut", "bar", "stacked", "line"]
const value = (v) => {
  const n = typeof v === "string" ? Number(v.replace(/[^0-9.]/g, "")) : v
  return Number.isFinite(n) && n >= 0 && n < 1e12 ? Math.round(n * 100) / 100 : 0
}
function cleanCharts(list) {
  return (Array.isArray(list) ? list : [])
    .slice(0, 4)
    .map((c) => {
      const type = CHART_TYPES.includes(c?.type) ? c.type : null
      const labels = (Array.isArray(c?.labels) ? c.labels : [])
        .slice(0, type === "donut" ? 5 : 12)
        .map((l) => str(String(l ?? ""), 24))
        .filter(Boolean)
      const series = (Array.isArray(c?.series) ? c.series : [])
        .slice(0, type === "donut" ? 1 : 3)
        .map((se, i) => ({
          name: str(se?.name, 28) || `Series ${i + 1}`,
          values: labels.map((_, k) => value(Array.isArray(se?.values) ? se.values[k] : 0)),
        }))
      const unit = str(c?.unit, 8) || null
      return {
        type,
        title: str(c?.title, 48),
        summary: str(c?.summary, 160),
        unit,
        labels,
        series,
      }
    })
    .filter(
      (c) =>
        c.type &&
        c.title &&
        c.labels.length >= 2 &&
        c.series.length &&
        c.series.some((se) => se.values.some((v) => v > 0)),
    )
}
function cleanScreen(j) {
  const columns = (Array.isArray(j?.table?.columns) ? j.table.columns : [])
    .slice(0, 6)
    .map((c) => ({
      label: str(c?.label, 24),
      kind: KINDS.includes(c?.kind) ? c.kind : "text",
    }))
    .filter((c) => c.label)
  const rows = (Array.isArray(j?.table?.rows) ? j.table.rows : [])
    .slice(0, 8)
    .filter((r) => Array.isArray(r))
    .map((r) => columns.map((_, i) => str(String(r[i] ?? ""), 48)))
  const statuses = {}
  for (const [k, v] of Object.entries(
    j?.table?.statuses && typeof j.table.statuses === "object" ? j.table.statuses : {},
  ).slice(0, 8)) {
    const key = str(k, 24)
    if (key && STATUS_VARIANTS.includes(v)) statuses[key] = v
  }
  const nav = (Array.isArray(j?.nav) ? j.nav : [])
    .slice(0, 7)
    .map((n) => ({
      label: str(n?.label, 24),
      icon: icon(n?.icon, "note"),
      count: num(n?.count),
    }))
    .filter((n) => n.label)
  const screen = {
    app: str(j?.app, 32),
    icon: icon(j?.icon, "project"),
    nav,
    page: {
      title: str(j?.page?.title, 40),
      description: str(j?.page?.description, 140),
      action: str(j?.page?.action, 28),
      secondary: str(j?.page?.secondary, 24) || null,
    },
    banner:
      j?.banner && ["info", "warning", "success"].includes(j.banner.kind) && str(j.banner.text, 140)
        ? { kind: j.banner.kind, text: str(j.banner.text, 140) }
        : null,
    metrics: (Array.isArray(j?.metrics) ? j.metrics : [])
      .slice(0, 4)
      .map((m) => ({
        label: str(m?.label, 28),
        value: str(m?.value, 16),
        change: str(m?.change, 14) || null,
        trend: ["up", "down", "flat"].includes(m?.trend) ? m.trend : null,
      }))
      .filter((m) => m.label && m.value),
    filters: (Array.isArray(j?.filters) ? j.filters : [])
      .slice(0, 4)
      .map((f) => ({ label: str(f?.label, 20), count: num(f?.count) }))
      .filter((f) => f.label),
    table: { columns, rows, statuses },
    charts: cleanCharts(j?.charts),
    inspector: j?.inspector
      ? {
          title: str(j.inspector.title, 40),
          action: str(j.inspector.action, 28),
          items: (Array.isArray(j.inspector.items) ? j.inspector.items : [])
            .slice(0, 6)
            .map((i) => ({
              label: str(i?.label, 24),
              value: str(i?.value, 60),
            }))
            .filter((i) => i.label && i.value),
        }
      : null,
  }
  if (!screen.app || !screen.page.title || nav.length < 2 || columns.length < 2 || rows.length < 2)
    throw Object.assign(new Error("unreadable"), { status: 502 })
  return screen
}
// ---- Replica of a Figma frame: the frame's regions are fixed; Copilot only writes what goes in each. ----
const REGION_KINDS = [
  "head",
  "title",
  "nav",
  "tree",
  "metrics",
  "chart",
  "donut",
  "stackbar",
  "area",
  "table",
  "list",
  "form",
  "cards",
  "text",
  "toolbar",
  "segmented",
  "steps",
  "footer",
  "aside",
  "column",
  "tabs",
  "timeline",
  "hero",
]
const FIGMA_SCREEN = `${PRODUCT_CONTEXT}
You are recreating a screen a designer drew in Figma, as closely as possible, in GitHub's Primer design system. The
layout is fixed: you get the frame's regions (id, layer name, kind, position in percent, and the exact words found in
that region). Do not add, remove, merge or move regions. Fill every region with content for the brief. Reuse the
region's own words exactly (titles, labels, column names, button text, nav items) and invent only what the frame
leaves as placeholders (numbers, rows, dates). Reply with ONLY a JSON object, no prose, no code fences:
{"app": string, "regions": {"<id>": <content>}}
Content by kind:
- head / toolbar: {"title": string, "items": [{"label": string, "count": null}], "search": string|null, "actions": string[]}
  (items = the header's top navigation tabs, first is current, [] if none; actions = 0 to 3 buttons, never nav words)
- nav / tree / tabs / segmented / steps: {"items": [{"label": string, "count": number|null}]}  (first item is current)
- title / text / hero / footer / aside / column: {"title": string|null, "text": string|null}
- metrics: {"items": [{"label": string, "value": string, "change": string|null, "trend": "up"|"down"|"flat"|null}]}
- chart / donut / stackbar / area: {"type": "donut"|"bar"|"stacked"|"line", "title": string, "summary": string,
  "unit": string|null, "labels": string[], "series": [{"name": string, "values": number[]}]}
  (donut kind -> donut, stackbar -> stacked, area -> line, chart -> whichever the region's name says; summary is the
  one-sentence takeaway with the key number)
- table / list / timeline / cards: {"title": string|null, "columns": [{"label": string, "kind": "text"|"number"|"money"|"status"|"person"|"date"}],
  "rows": string[][], "statuses": {"<status word>": "success"|"attention"|"danger"|"done"|"accent"|"secondary"}}
  (3 to 6 columns, 3 to 8 rows sized to the region)
- form: {"title": string|null, "fields": [{"label": string, "value": string}], "action": string|null}
app is the product name shown in the frame, or a short invented one if the frame has none. Realistic, specific sample
data in the brief's domain; never real people's names, lorem ipsum or placeholder text.`

// Recreating a screenshot: no frame data, so Copilot reads the layout from the image itself.
const IMAGE_SCREEN = `${PRODUCT_CONTEXT}
You are recreating a screen from the attached image, as closely as possible, in GitHub's Primer design system. Divide
the image into 3 to 12 regions that match what you see (header, navigation, each chart, each table, metric rows,
forms, text blocks); regions must not overlap. Copy every visible word exactly and invent only what is unreadable.
Reply with ONLY a JSON object, no prose, no code fences:
{"app": string, "ratio": number (image width / height), "regions": [{"id": "r0", "name": string, "kind": one of
${REGION_KINDS.join(", ")}, "x": number, "y": number, "w": number, "h": number, "content": <content for its kind>}]}
x, y, w, h are percentages of the image (0 to 100).
${FIGMA_SCREEN.slice(FIGMA_SCREEN.indexOf("Content by kind:"))}`

function cleanRegion(kind, c) {
  if (!c || typeof c !== "object") return null
  const items = (max) =>
    (Array.isArray(c.items) ? c.items : [])
      .slice(0, max)
      .map((i) => ({ label: str(typeof i === "string" ? i : i?.label, 32), count: num(i?.count) }))
      .filter((i) => i.label)
  if (["head", "toolbar"].includes(kind))
    return {
      title: str(c.title, 48),
      items: items(8),
      search: str(c.search, 40) || null,
      actions: (Array.isArray(c.actions) ? c.actions : [])
        .slice(0, 3)
        .map((a) => str(a, 28))
        .filter(Boolean),
    }
  if (["nav", "tree", "tabs", "segmented", "steps"].includes(kind)) return { items: items(10) }
  if (kind === "metrics")
    return {
      items: (Array.isArray(c.items) ? c.items : [])
        .slice(0, 6)
        .map((m) => ({
          label: str(m?.label, 28),
          value: str(m?.value, 16),
          change: str(m?.change, 16) || null,
          trend: ["up", "down", "flat"].includes(m?.trend) ? m.trend : null,
        }))
        .filter((m) => m.label && m.value),
    }
  if (["chart", "donut", "stackbar", "area"].includes(kind)) {
    const want = { donut: "donut", stackbar: "stacked", area: "line" }[kind]
    const [chart] = cleanCharts([{ ...c, type: want ?? c.type }])
    return chart ?? null
  }
  if (["table", "list", "timeline", "cards"].includes(kind)) {
    const columns = (Array.isArray(c.columns) ? c.columns : [])
      .slice(0, 6)
      .map((x) => ({ label: str(x?.label, 24), kind: KINDS.includes(x?.kind) ? x.kind : "text" }))
      .filter((x) => x.label)
    const rows = (Array.isArray(c.rows) ? c.rows : [])
      .slice(0, 10)
      .filter((r) => Array.isArray(r))
      .map((r) => columns.map((_, i) => str(String(r[i] ?? ""), 48)))
    const statuses = {}
    for (const [k, v] of Object.entries(
      c.statuses && typeof c.statuses === "object" ? c.statuses : {},
    ).slice(0, 8))
      if (str(k, 24) && STATUS_VARIANTS.includes(v)) statuses[str(k, 24)] = v
    return columns.length && rows.length
      ? { title: str(c.title, 48) || null, columns, rows, statuses }
      : null
  }
  if (kind === "form")
    return {
      title: str(c.title, 48) || null,
      fields: (Array.isArray(c.fields) ? c.fields : [])
        .slice(0, 8)
        .map((f) => ({ label: str(f?.label, 28), value: str(f?.value, 60) }))
        .filter((f) => f.label),
      action: str(c.action, 28) || null,
    }
  return { title: str(c.title, 60) || null, text: str(c.text, 280) || null }
}
function cleanFigmaFrame(f) {
  const ratio = Number(f?.ratio)
  const regions = (Array.isArray(f?.regions) ? f.regions : [])
    .slice(0, 14)
    .map((r) => ({
      id: /^r\d{1,2}$/.test(r?.id) ? r.id : null,
      name: str(r?.name, 60),
      kind: REGION_KINDS.includes(r?.kind) ? r.kind : "text",
      x: Number(r?.x),
      y: Number(r?.y),
      w: Number(r?.w),
      h: Number(r?.h),
      texts: (Array.isArray(r?.texts) ? r.texts : [])
        .slice(0, 16)
        .map((t) => str(t, 60))
        .filter(Boolean),
    }))
    .filter(
      (r) => r.id && [r.x, r.y, r.w, r.h].every((v) => Number.isFinite(v) && v >= 0 && v <= 100),
    )
  return regions.length && ratio > 0.2 && ratio < 6 ? { ratio, regions } : null
}
function cleanFigmaScreen(j, frame) {
  const content = j?.regions && typeof j.regions === "object" ? j.regions : {}
  const regions = frame.regions.map(({ texts, ...r }) => ({
    ...r,
    content: cleanRegion(r.kind, content[r.id]),
  }))
  if (regions.filter((r) => r.content).length < Math.ceil(regions.length / 2))
    throw Object.assign(new Error("unreadable"), { status: 502 })
  return { layout: "figma", app: str(j?.app, 32) || "Prototype", ratio: frame.ratio, regions }
}
// A picture of the frame or screenshot goes to Copilot alongside the text, when there is one.
function cleanImage(i) {
  return i &&
    /^image\/(png|jpeg)$/.test(i.mime) &&
    typeof i.data === "string" &&
    i.data.length > 0 &&
    i.data.length <= 1_500_000 &&
    /^[A-Za-z0-9+/=]+$/.test(i.data)
    ? { type: "blob", data: i.data, mimeType: i.mime, displayName: "design" }
    : null
}
async function writeImageScreen({ brief, image }) {
  const session = await (
    await client()
  ).createSession({
    model: "auto",
    availableTools: [],
    systemMessage: { mode: "replace", content: IMAGE_SCREEN },
    onPermissionRequest: () => ({
      kind: "denied-no-approval-rule-and-could-not-request-from-user",
    }),
  })
  try {
    const reply = await session.sendAndWait(
      { prompt: `Brief:\n<<<\n${brief}\n>>>\nRecreate the attached screen.`, attachments: [image] },
      150_000,
    )
    const text = String(reply?.data?.content ?? "")
    const j = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1))
    const list = Array.isArray(j?.regions) ? j.regions.slice(0, 14) : []
    const frame = cleanFigmaFrame({
      ratio: Number(j?.ratio) || 1.6,
      regions: list.map((r, i) => ({ ...r, id: `r${i}`, texts: [] })),
    })
    if (!frame) throw Object.assign(new Error("unreadable"), { status: 502 })
    return cleanFigmaScreen(
      { app: j?.app, regions: Object.fromEntries(list.map((r, i) => [`r${i}`, r?.content])) },
      frame,
    )
  } catch (error) {
    if (error?.status) throw error
    throw Object.assign(new Error("unreadable"), { status: 502 })
  } finally {
    await session.disconnect().catch(() => {})
  }
}
async function writeFigmaScreen({ brief, frame, base, ask, image }) {
  const session = await (
    await client()
  ).createSession({
    model: "auto",
    availableTools: [],
    systemMessage: { mode: "replace", content: FIGMA_SCREEN },
    onPermissionRequest: () => ({
      kind: "denied-no-approval-rule-and-could-not-request-from-user",
    }),
  })
  try {
    const regions = frame.regions.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      at: `x ${r.x}% y ${r.y}% w ${r.w}% h ${r.h}%`,
      words: r.texts,
    }))
    const current = base
      ? Object.fromEntries(base.regions.map((r) => [r.id, r.content]).filter(([, c]) => c))
      : null
    const reply = await session.sendAndWait(
      {
        prompt:
          `Brief:\n<<<\n${brief}\n>>>\nFrame regions (fixed):\n<<<\n${JSON.stringify(regions)}\n>>>` +
          (current
            ? `\n\nCurrent content (JSON). Keep everything the change doesn't touch:\n<<<\n${JSON.stringify({ app: base.app, regions: current })}\n>>>`
            : "") +
          (ask ? `\n\nRequested change (content only; the layout stays):\n<<<\n${ask}\n>>>` : "") +
          (image
            ? "\n\nThe attached image is the design: match its words and what each region shows."
            : ""),
        ...(image ? { attachments: [image] } : {}),
      },
      image ? 150_000 : 120_000,
    )
    const text = String(reply?.data?.content ?? "")
    return cleanFigmaScreen(
      JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)),
      frame,
    )
  } catch (error) {
    if (error?.status) throw error
    throw Object.assign(new Error("unreadable"), { status: 502 })
  } finally {
    await session.disconnect().catch(() => {})
  }
}

async function writeScreen(req) {
  const body = await readJson(req, 1_700_000) // room for a design image
  const { plan, current, change, figma, image: img } = body
  // A long conversation (plus memories and learnings) keeps its most recent 8000 characters rather than failing.
  const brief = typeof body.brief === "string" ? body.brief.slice(-8000) : body.brief
  const image = cleanImage(img)
  // A screen already made as a replica keeps its regions as the layout, even without frame data (image imports).
  const frame =
    cleanFigmaFrame(figma) ??
    (current?.layout === "figma"
      ? cleanFigmaFrame({
          ratio: current.ratio,
          regions: (current.regions ?? []).map((r) => ({ ...r, texts: [] })),
        })
      : null)
  if (!frame && image && !current) {
    if (typeof brief !== "string" || brief.trim().length < 3 || brief.length > 8000)
      throw Object.assign(new Error("bad-brief"), { status: 400 })
    return writeImageScreen({ brief, image })
  }
  if (frame) {
    if (typeof brief !== "string" || brief.trim().length < 3 || brief.length > 8000)
      throw Object.assign(new Error("bad-brief"), { status: 400 })
    // The current content survives only if it was made for this same frame.
    const base =
      current?.layout === "figma" && Array.isArray(current.regions)
        ? {
            app: str(current.app, 32),
            regions: current.regions.filter((r) =>
              frame.regions.some((f) => f.id === r?.id && f.kind === r?.kind),
            ),
          }
        : null
    const ask = typeof change === "string" ? change.trim().slice(0, 1000) : ""
    return writeFigmaScreen({ brief, frame, base, ask, image })
  }
  // Revising: the current screen (validated again here) plus one requested change.
  let base = null
  if (current && typeof current === "object") {
    try {
      base = cleanScreen(current)
    } catch {
      base = null
    }
  }
  const ask = typeof change === "string" ? change.trim().slice(0, 1000) : ""
  if (typeof brief !== "string" || brief.trim().length < 3 || brief.length > 8000)
    throw Object.assign(new Error("bad-brief"), { status: 400 })
  const willBuild = Array.isArray(plan?.willBuild)
    ? plan.willBuild
        .filter((x) => typeof x === "string")
        .slice(0, 5)
        .join("; ")
        .slice(0, 800)
    : ""
  const session = await (
    await client()
  ).createSession({
    model: "auto",
    availableTools: [],
    systemMessage: { mode: "replace", content: SCREEN },
    onPermissionRequest: () => ({
      kind: "denied-no-approval-rule-and-could-not-request-from-user",
    }),
  })
  try {
    const reply = await session.sendAndWait(
      {
        prompt:
          `Brief:\n<<<\n${brief}\n>>>\nAgreed scope: ${willBuild || "(none)"}` +
          (base
            ? `\n\nCurrent screen (JSON). Keep everything the change doesn't touch:\n<<<\n${JSON.stringify(base)}\n>>>`
            : "") +
          (ask ? `\n\nRequested change:\n<<<\n${ask}\n>>>` : ""),
      },
      base ? 150_000 : 90_000, // a revision writes the whole screen again,
    )
    const text = String(reply?.data?.content ?? "")
    return cleanScreen(JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)))
  } catch (error) {
    if (error?.status) throw error
    throw Object.assign(new Error("unreadable"), { status: 502 })
  } finally {
    await session.disconnect().catch(() => {})
  }
}

let clientPromise
function client() {
  clientPromise ??= (async () => {
    if (!token && !LOCAL) throw Object.assign(new Error("no-token"), { status: 401 })
    const c = new CopilotClient(
      LOCAL
        ? {
            mode: "empty",
            logLevel: "error",
            useLoggedInUser: true,
            baseDirectory: mkdtempSync(path.join(tmpdir(), "replica-local-")),
          }
        : {
            mode: "empty",
            logLevel: "error",
            gitHubToken: token,
            useLoggedInUser: false,
            baseDirectory: mkdtempSync(path.join(tmpdir(), "copilot-")),
          },
    )
    await c.start()
    const auth = await c.getAuthStatus()
    if (!auth?.isAuthenticated) {
      await c.stop().catch(() => {})
      throw Object.assign(new Error("no-copilot"), { status: 403 })
    }
    return c
  })().catch((error) => {
    clientPromise = undefined
    throw error
  })
  return clientPromise
}

// Connect's "Check Copilot" step: signed in, and the seat can see models. listModels makes no model call, so it costs nothing.
async function checkCopilot() {
  let c
  try {
    c = await client()
  } catch (error) {
    return {
      ok: false,
      reason: error?.message === "no-copilot" ? "no-copilot" : "unavailable",
    }
  }
  try {
    const models = await c.listModels()
    return models.length ? { ok: true, models: models.length } : { ok: false, reason: "no-copilot" }
  } catch {
    return { ok: false, reason: "no-copilot" }
  }
}

const conversations = new Map() // id -> session, newest last
async function conversation(id) {
  const existing = conversations.get(id)
  if (existing) {
    conversations.delete(id)
    conversations.set(id, existing)
    return { session: existing, fresh: false }
  }
  const session = await (
    await client()
  ).createSession({
    model: "auto",
    streaming: true,
    availableTools: [],
    systemMessage: { mode: "replace", content: ADVISOR },
    onPermissionRequest: () => ({
      kind: "denied-no-approval-rule-and-could-not-request-from-user",
    }),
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
  const lines = (Array.isArray(history) ? history : [])
    .slice(-20)
    .filter((h) => (h?.role === "user" || h?.role === "copilot") && typeof h.text === "string")
    .map((h) => `${h.role === "user" ? "Person" : "Copilot"}: ${h.text.slice(0, 2000)}`)
  return lines.length
    ? `Earlier in this conversation:\n${lines.join("\n\n")}\n\nNow the person says:\n${message}`
    : message
}

function readJson(req, limit = 32_000) {
  return new Promise((ok, no) => {
    let s = ""
    req.on("data", (d) => {
      s += d
      if (s.length > limit) {
        no(Object.assign(new Error("too-large"), { status: 413 }))
        req.destroy()
      }
    })
    req.on("end", () => {
      try {
        ok(JSON.parse(s || "{}"))
      } catch {
        no(Object.assign(new Error("bad-json"), { status: 400 }))
      }
    })
    req.on("error", no)
  })
}

async function streamChat(req, res) {
  const { conversationId, message, history } = await readJson(req)
  if (typeof conversationId !== "string" || !/^[\w-]{8,64}$/.test(conversationId))
    throw Object.assign(new Error("bad-conversation"), { status: 400 })
  if (typeof message !== "string" || !message.trim() || message.length > 4000)
    throw Object.assign(new Error("bad-message"), { status: 400 })
  const { session, fresh } = await conversation(conversationId)
  const prompt = fresh ? primed(history, message) : message
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-store",
  })
  const write = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      write("error", { code: "timeout" })
      finish()
    }, 120_000)
    const offs = [
      session.on("assistant.message_delta", (e) => write("delta", { text: e.data.deltaContent })),
      session.on("session.error", () => {
        write("error", { code: "copilot" })
        finish()
      }),
      session.on("session.idle", () => {
        write("done", {})
        finish()
      }),
    ]
    function finish() {
      clearTimeout(timer)
      offs.forEach((off) => off?.())
      resolve()
    }
    session.send({ prompt }).catch(() => {
      write("error", { code: "copilot" })
      finish()
    })
  })
  res.end()
}

function cleanSuggestions(value) {
  if (!Array.isArray(value)) return []
  return value.slice(0, 3).flatMap((item) => {
    const ask = typeof item?.ask === "string" ? item.ask.trim().slice(0, 120) : ""
    const options = Array.isArray(item?.options)
      ? item.options
          .filter((o) => typeof o === "string" && o.trim())
          .slice(0, 3)
          .map((o) => o.trim().slice(0, 60))
      : []
    if (!ask || options.length < 2) return []
    const pick =
      Number.isInteger(item.pick) && item.pick >= 0 && item.pick < options.length ? item.pick : 0
    return [{ ask, options, pick }]
  })
}
function cleanList(value) {
  return Array.isArray(value)
    ? value
        .filter((v) => typeof v === "string" && v.trim())
        .map((v) => v.trim().slice(0, 160))
        .slice(0, 5)
    : []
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
  const defs = Array.isArray(template)
    ? template
        .filter((t) => t && typeof t.key === "string" && typeof t.title === "string")
        .slice(0, 12)
    : []
  if (!defs.length) throw Object.assign(new Error("bad-template"), { status: 400 })
  const written = sections && typeof sections === "object" ? sections : {}
  const wanted = (
    only
      ? defs.filter((d) => d.key === only)
      : defs.filter((d) => !String(written[d.key] ?? "").trim())
  ).map((d) => d.key)
  if (!wanted.length) return { sections: {} }
  const have = defs
    .filter((d) => String(written[d.key] ?? "").trim())
    .map((d) => `## ${d.title}\n${String(written[d.key]).slice(0, 2000)}`)
    .join("\n\n")
  const asks = defs
    .filter((d) => wanted.includes(d.key))
    .map(
      (d) =>
        `- ${d.key}: ${d.title}. ${String(d.hint ?? "")}${only ? " (rewrite this section, improving what is there)" : ""}`,
    )
    .join("\n")
  const prompt = `PRD title: ${String(title ?? "").slice(0, 120)}\n\nNotes and uploaded text:\n<<<\n${String(source ?? "").slice(0, 8000) || "(none)"}\n>>>\n\nSections already written:\n<<<\n${have || "(none)"}\n>>>\n\nTeam guidance:\n${String(team ?? "").slice(0, 2400)}\n\nWrite these sections:\n${asks}`
  const session = await (
    await client()
  ).createSession({
    model: "auto",
    availableTools: [],
    systemMessage: { mode: "replace", content: PRD_SYSTEM },
    onPermissionRequest: () => ({
      kind: "denied-no-approval-rule-and-could-not-request-from-user",
    }),
  })
  try {
    const reply = await session.sendAndWait({ prompt: prompt.slice(0, 24000) }, 120_000)
    const text = String(reply?.data?.content ?? "")
    const json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1))
    const out = {}
    for (const key of wanted)
      if (typeof json?.sections?.[key] === "string" && json.sections[key].trim())
        out[key] = json.sections[key].trim().slice(0, 2000)
    if (!Object.keys(out).length) throw Object.assign(new Error("unreadable"), { status: 502 })
    return { sections: out }
  } catch (error) {
    if (error?.status) throw error
    throw Object.assign(new Error("unreadable"), { status: 502 })
  } finally {
    await session.disconnect().catch(() => {})
  }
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
  const items = Array.isArray(evidence)
    ? evidence
        .filter((e) => e && typeof e.id === "string" && typeof e.text === "string")
        .slice(0, 60)
    : []
  if (!items.length) return { analyzed: 0, categorized: 0, suggestions: [] }
  const known = Array.isArray(existing)
    ? existing.filter((t) => typeof t === "string").slice(0, 60)
    : []
  const prompt = `Requests (id: text):\n${items.map((e) => `${e.id}: ${e.text.slice(0, 400).replace(/\s+/g, " ")}`).join("\n")}\n\nExisting learnings (don't repeat):\n${known.map((t) => `- ${t.slice(0, 120)}`).join("\n") || "(none)"}`
  const session = await (
    await client()
  ).createSession({
    model: "auto",
    availableTools: [],
    systemMessage: { mode: "replace", content: LEARN_SYSTEM },
    onPermissionRequest: () => ({
      kind: "denied-no-approval-rule-and-could-not-request-from-user",
    }),
  })
  try {
    const reply = await session.sendAndWait({ prompt: prompt.slice(0, 30000) }, 120_000)
    const text = String(reply?.data?.content ?? "")
    const json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1))
    const ids = new Set(items.map((e) => e.id))
    const suggestions = (Array.isArray(json?.suggestions) ? json.suggestions : [])
      .map((x) => ({
        title: String(x?.title ?? "")
          .trim()
          .slice(0, 80),
        guidance: String(x?.guidance ?? "")
          .trim()
          .slice(0, 280),
        theme: ["Product", "Engineering", "Design", "Content"].includes(x?.theme)
          ? x.theme
          : "Product",
        sources: (Array.isArray(x?.sources) ? x.sources : [])
          .filter((id) => ids.has(id))
          .slice(0, 12),
      }))
      .filter((x) => x.title && x.guidance && x.sources.length)
      .slice(0, 5)
    const categorized = Math.max(
      0,
      Math.min(items.length, Number.isFinite(json?.categorized) ? Math.round(json.categorized) : 0),
    )
    return { analyzed: items.length, categorized, suggestions }
  } catch (error) {
    if (error?.status) throw error
    throw Object.assign(new Error("unreadable"), { status: 502 })
  } finally {
    await session.disconnect().catch(() => {})
  }
}

// Memories: Copilot reads one spec or one conversation and proposes lasting facts or decisions about the product
// (for example "Guest checkout must stay; legal confirmed it"). It only proposes; the person saves, edits or dismisses.
const REMEMBER_SYSTEM = `${PRODUCT_CONTEXT}
You suggest memories: lasting facts, decisions or constraints about the product that a teammate building the next
prototype in this repository should know. Good: "Guest checkout must stay; legal confirmed it." "Returning customers are
64% of desktop orders." Not memories: tasks, open questions, opinions about this one screen, or anything the text doesn't say.
Never invent facts. Reply with ONLY a JSON object, no prose, no code fences:
{"suggestions": [{"text": string, "topics": string[]}]}
At most 3 suggestions; text one sentence under 200 characters; topics 1-3 short lowercase words. Skip anything that
repeats an existing memory.`
async function suggestMemories(req) {
  const { kind, title, text, existing } = await readJson(req, 40_000)
  if (typeof text !== "string" || text.trim().length < 20) return { suggestions: [] }
  const known = Array.isArray(existing)
    ? existing.filter((t) => typeof t === "string").slice(0, 60)
    : []
  const what = kind === "spec" ? "Spec" : "Conversation"
  const prompt = `${what}: ${String(title ?? "").slice(0, 120)}\n<<<\n${text.slice(0, 24000)}\n>>>\n\nExisting memories (don't repeat):\n${known.map((t) => `- ${t.slice(0, 160)}`).join("\n") || "(none)"}`
  const session = await (
    await client()
  ).createSession({
    model: "auto",
    availableTools: [],
    systemMessage: { mode: "replace", content: REMEMBER_SYSTEM },
    onPermissionRequest: () => ({
      kind: "denied-no-approval-rule-and-could-not-request-from-user",
    }),
  })
  try {
    const reply = await session.sendAndWait({ prompt: prompt.slice(0, 30000) }, 120_000)
    const out = String(reply?.data?.content ?? "")
    const json = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1))
    const suggestions = (Array.isArray(json?.suggestions) ? json.suggestions : [])
      .map((x) => ({
        text: String(x?.text ?? "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 200),
        topics: (Array.isArray(x?.topics) ? x.topics : [])
          .filter((t) => typeof t === "string")
          .map((t) => t.toLowerCase().trim().slice(0, 24))
          .filter(Boolean)
          .slice(0, 3),
      }))
      .filter((x) => x.text)
      .slice(0, 3)
    return { suggestions }
  } catch (error) {
    if (error?.status) throw error
    throw Object.assign(new Error("unreadable"), { status: 502 })
  } finally {
    await session.disconnect().catch(() => {})
  }
}

async function checkBrief(req) {
  const { brief, lenses } = await readJson(req)
  if (typeof brief !== "string" || brief.trim().length < 3 || brief.length > 9000)
    throw Object.assign(new Error("bad-brief"), { status: 400 })
  const session = await (
    await client()
  ).createSession({
    model: "auto",
    availableTools: [],
    systemMessage: { mode: "replace", content: BRIEF },
    onPermissionRequest: () => ({
      kind: "denied-no-approval-rule-and-could-not-request-from-user",
    }),
  })
  try {
    const reply = await session.sendAndWait(
      {
        prompt: `Lenses to emphasise: ${
          Array.isArray(lenses)
            ? lenses
                .filter((l) => typeof l === "string")
                .slice(0, 4)
                .join(", ")
            : "Product"
        }\n\nBrief:\n<<<\n${brief}\n>>>`,
      },
      90_000,
    )
    const text = String(reply?.data?.content ?? "")
    const json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1))
    return {
      willBuild: cleanList(json.willBuild),
      wontTouch: cleanList(json.wontTouch),
      productPoints: cleanList(json.productPoints),
      scopeClear: json.scopeClear === true,
      suggestions: cleanSuggestions(json.suggestions),
    }
  } catch (error) {
    if (error?.status) throw error
    throw Object.assign(new Error("unreadable"), { status: 502 })
  } finally {
    await session.disconnect().catch(() => {})
  }
}

createServer(async (req, res) => {
  const send = (status, value) => {
    if (!res.headersSent) res.writeHead(status, { "content-type": "application/json" })
    res.end(JSON.stringify(value))
  }
  if (LOCAL && !localAllowed(req)) return send(403, { error: "forbidden" })
  try {
    if (req.method === "GET" && req.url === "/health") {
      await client()
      return send(200, { ok: true })
    }
    if (req.method === "GET" && req.url === "/check") return send(200, await checkCopilot())
    if (req.method === "POST" && req.url === "/chat") return await streamChat(req, res)
    if (req.method === "POST" && req.url === "/brief") return send(200, await checkBrief(req))
    if (req.method === "POST" && req.url === "/screen") return send(200, await writeScreen(req))
    if (req.method === "POST" && req.url === "/prd") return send(200, await draftPrd(req))
    if (req.method === "POST" && req.url === "/learn") return send(200, await findLearnings(req))
    if (req.method === "POST" && req.url === "/remember")
      return send(200, await suggestMemories(req))
    send(404, { error: "not-found" })
  } catch (error) {
    console.error(
      "request failed:",
      error?.message === "no-token" ? "no-token" : (error?.name ?? "error"),
    )
    send(error?.status ?? 500, {
      error: error?.status ? error.message : "failed",
    })
  }
}).listen(Number(process.env.PORT) || 8080, LOCAL ? "127.0.0.1" : undefined, () =>
  console.log(`copilot ${LOCAL ? "local agent" : "seat"} on :${Number(process.env.PORT) || 8080}`),
)
