// Social clips: Customize (guardrails, skills, hooks) recorded from the real copilot-poc frontend served locally
// inside Playwright. api/customize is answered in the browser with the sample defaults; nothing leaves the machine.
import fs from "node:fs"
import { open, extra, BASE } from "./harness.mjs"
const OUT = process.env.OUT || "out"
const defaults = JSON.parse(fs.readFileSync(new URL("./defaults.json", import.meta.url)))
let custom = defaults.custom.map((i) => ({ ...i }))
extra.push([/^api\/customize$/, async (method, body) => {
  if (method === "PUT") custom = body
  return custom
}])
const { browser, page } = await open({ scale: 3 })
const wait = (ms) => page.waitForTimeout(ms)
const shot = async (name) => { await page.screenshot({ path: `${OUT}/${name}.png` }); console.log("shot", name) }
const boxes = JSON.parse(fs.readFileSync(`${OUT}/boxes.json`, "utf8"))
const box = async (name, loc) => {
  const b = await loc.boundingBox({ timeout: 1500 }).catch(() => null)
  if (b) boxes[name] = { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) }
  fs.writeFileSync(`${OUT}/boxes.json`, JSON.stringify(boxes, null, 1))
}
const moveTo = async (loc, steps = 16) => {
  const b = await loc.boundingBox()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps })
}
const add = async (key, name, text, when) => {
  await page.locator("#kadd").scrollIntoViewIfNeeded()
  await wait(500)
  await shot(`cu-${key}-form`)
  await page.locator("#kname").click()
  await page.keyboard.type(name, { delay: 30 })
  if (when) await page.locator("#kwhen").selectOption(when)
  await page.locator("#ktext").click()
  await page.keyboard.type(text, { delay: 14 })
  await wait(300)
  await shot(`cu-${key}-typed`)
  await box(`${key}-form`, page.locator("#kadd"))
  const go = page.locator("#kadd button[type=submit]")
  await box(`${key}-addbtn`, go)
  await moveTo(go)
  await wait(200)
  await go.click()
  await wait(900)
  const last = page.locator("#klist li").last()
  await last.scrollIntoViewIfNeeded()
  await wait(500)
  await shot(`cu-${key}-added`)
  await box(`${key}-new`, last)
}
const tab = async (label) => {
  const t = page.locator("#ktabs .ktab", { hasText: label })
  await moveTo(t, 10)
  await t.click()
  await wait(900)
}

await page.goto(BASE + "#/customize")
await page.locator("#klist li").first().waitFor()
await wait(1200)
await tab("Guardrails")
await page.evaluate(() => window.scrollTo(0, 0))
await wait(300)
await shot("cu-guard")
await box("guard-list", page.locator("#klist"))
// switch one rule off and back on
const sw = page.locator("#klist li .switch").nth(1)
await box("guard-switch", sw)
await moveTo(sw)
await wait(200)
await sw.click()
await wait(600)
await shot("cu-guard-off")
await sw.click()
await wait(600)
await shot("cu-guard-on")
await add("guard", "Plain language", "Write labels the way fundraisers say them: follow-up, donor, gift. No jargon.")

await page.evaluate(() => window.scrollTo(0, 0))
await tab("Skills")
await shot("cu-skills")
await box("skills-list", page.locator("#klist"))
await add("skill", "/empty-states", "Design an empty state for every list: say what is missing and the one next step.")

await page.evaluate(() => window.scrollTo(0, 0))
await tab("Hooks")
await shot("cu-hooks")
await box("hooks-list", page.locator("#klist"))
await add("hook", "Content check", "Check every label against the team's own words before the build is shown.", "after-build")
await browser.close()
console.log("done")
