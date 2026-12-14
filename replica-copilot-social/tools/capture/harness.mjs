// Serves copilot-poc/public from disk at the site's own URL inside Playwright and answers every api/* and auth/*
// call with sample JSON. Nothing leaves the machine: any other request is aborted. Sample data only.
import { chromium } from "/opt/node-tools/node_modules/playwright/index.mjs"
import fs from "node:fs"
import path from "node:path"
import { screen, plan, REPLY1, REPLY2 } from "./data.mjs"
const PUB = process.env.COPILOT_PUBLIC || path.resolve(path.dirname(new URL(import.meta.url).pathname), "../../../copilot-poc/public")
const defaults = JSON.parse(fs.readFileSync(new URL("./defaults.json", import.meta.url)))
export const ORIGIN = "https://replica.agentsandhumans.ai"
export const BASE = ORIGIN + "/copilot/"
const NOW = Date.UTC(2026, 11, 12, 15)
const sse = (text) => `event: delta\ndata: ${JSON.stringify({ text })}\n\nevent: done\ndata: {}\n\n`
export const TRACK = { 10: 0.01, 11: 0.005, 12: 0, 13: -0.002, 14: -0.014, 15: -0.018, 16: -0.022 }
const SF_SHIM = `
;(() => {
  window.__TRACK = ${JSON.stringify(TRACK)}
  const fit = (el) => {
    const cs = getComputedStyle(el)
    if (/monospace/.test(cs.fontFamily)) { el.style.letterSpacing = "0.036em"; return }
    if (!/Inter/.test(cs.fontFamily)) return
    const px = parseFloat(cs.fontSize)
    if (px >= 20) { el.style.fontFamily = '"Inter Display", Inter, sans-serif'; el.style.letterSpacing = "0em"; return }
    const t = window.__TRACK[Math.round(px)]
    if (t != null) el.style.letterSpacing = (t + (parseInt(cs.fontWeight) >= 600 ? (Math.round(px) === 13 ? 0.006 : 0.012) : 0)).toFixed(3) + "em"
  }
  const all = () => document.querySelectorAll("body, body *").forEach(fit)
  const mo = new MutationObserver(() => all())
  addEventListener("DOMContentLoaded", all); setTimeout(all, 0); all()
  mo.observe(document.documentElement, { childList: true, subtree: true })
})()
`
export const timing = { design: 15000, revise: 3000, plan: 600 }
export const calls = []
// Extra sample routes for this capture: [regex, async (method, body, match) => json]
export const extra = []
export async function open({ width = 1280, height = 720, scale = 3, reduced = false } = {}) {
  const browser = await chromium.launch()
  const ctx = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: scale, colorScheme: "light",
    reducedMotion: reduced ? "reduce" : "no-preference",
  })
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: ORIGIN })
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem("replica-poc-agent", "cloud")
      localStorage.setItem("replica-poc-collapsed", "1")
    } catch {}
    let n = 0
    if (window.crypto?.randomUUID)
      crypto.randomUUID = () => `d9c04d7f-0000-4000-8000-${String(++n).padStart(12, "0")}`
    const rnd = Math.random
    // The dither field picks its palette at random: hold it on green, as in the originals.
    Math.random = () => (/dither\.js/.test(new Error().stack || "") ? 0.4 : rnd())
  })
  // The Pick & polish thread prints the time of day. Hold the browser clock at the harness's build time (NOW, which
  // api/screen already returns as builtAt) plus real elapsed time, one offset for every frame, so durations stay real.
  await ctx.addInitScript((off) => {
    const Real = Date
    function D(...a) {
      if (!new.target) return new Real(Real.now() + off).toString()
      return a.length ? new Real(...a) : new Real(Real.now() + off)
    }
    D.prototype = Real.prototype
    D.now = () => Real.now() + off
    D.parse = Real.parse
    D.UTC = Real.UTC
    window.Date = D
  }, NOW - Date.now())
  let messageCalls = 0
  const api = {
    "api/me": { login: "NETWORK101" },
    "api/sessions": { sessions: [] },
    "api/lenses": defaults.lenses,
    "api/customize": defaults.custom,
    "api/memories": { memories: [], scope: "private" },
    "api/learnings": { learnings: [] },
    "api/notes": { notes: [] },
    "api/figma/templates": { templates: [] },
    "api/agent-mode": { mode: "cloud" },
    "api/local-status": { connected: false },
    "api/copilot-check": { ok: true },
    "auth/options": { github: true, dev: false },
  }
  await ctx.route("**/*", async (route) => {
    const req = route.request()
    const u = new URL(req.url())
    if (u.origin !== ORIGIN || !u.pathname.startsWith("/copilot/")) {
      if (!u.protocol.startsWith("data") && !u.protocol.startsWith("blob")) console.log("blocked:", req.url())
      return route.abort()
    }
    const rest = u.pathname.slice("/copilot/".length)
    if (/^(api|auth)\//.test(rest)) {
      const body = req.postData() ? JSON.parse(req.postData() || "{}") : {}
      calls.push({ t: Date.now(), method: req.method(), path: rest, body })
      if (rest === "api/message") {
        messageCalls++
        if (messageCalls === 1) {
          await new Promise((r) => setTimeout(r, timing.plan))
          return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ plan, ms: 2400 }) })
        }
        return route.fulfill({ status: 200, contentType: "text/event-stream", body: sse(messageCalls === 2 ? REPLY1 : REPLY2) })
      }
      if (rest === "api/screen") {
        await new Promise((r) => setTimeout(r, body.change ? timing.revise : timing.design))
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ screen: screen(body.change ? 3 : 7), builtAt: NOW }) })
      }
      for (const [re, fn] of extra) {
        const m = re.exec(rest)
        if (m) {
          const out = await fn(req.method(), body, m)
          if (out !== undefined) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(out) })
        }
      }
      if (!(rest in api)) console.log("unmocked:", req.method(), rest)
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(api[rest] ?? {}) })
    }
    let file = path.join(PUB, decodeURIComponent(rest))
    if (!file.startsWith(PUB)) return route.abort()
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html")
    if (!fs.existsSync(file)) { console.log("404:", rest); return route.fulfill({ status: 404, body: "" }) }
    // The originals were captured on a Mac, where the preview frame's system font stack resolves to SF Pro. SF Pro
    // isn't installed here, so the capture stands in Inter (text) / Inter Display (20px and up) with SF-like tracking,
    // fitted to the originals' line widths. Capture-only; the app's files are not changed.
    if (rest === "preview/preview.css")
      return route.fulfill({ status: 200, contentType: "text/css", body: fs.readFileSync(file, "utf8") +
        '\n:root{--fontStack-sansSerif:Inter,sans-serif;--fontStack-sansSerifDisplay:Inter,sans-serif;--fontStack-system:Inter,sans-serif}\n' })
    if (rest === "preview/preview.js")
      return route.fulfill({ status: 200, contentType: "text/javascript", body: fs.readFileSync(file, "utf8") + SF_SHIM })
    return route.fulfill({ path: file })
  })
  const page = await ctx.newPage()
  page.on("pageerror", (e) => console.log("pageerror:", e.message))
  return { browser, ctx, page }
}
