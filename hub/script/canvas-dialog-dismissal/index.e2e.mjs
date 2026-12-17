import { fileURLToPath } from "node:url"

import react from "@vitejs/plugin-react"
import { chromium } from "playwright"
import { createServer } from "vite"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"

import { viteAliases } from "../../vite-aliases.ts"

const root = fileURLToPath(new URL(".", import.meta.url))
let server
let browser
let page

async function events() {
  return page.evaluate(() => window.dialogEvents)
}

async function open(scenario, title, role = "dialog") {
  await page.goto(`${server.resolvedUrls.local[0]}#${scenario}`)
  await page.getByRole("button", { name: `Open ${title}` }).click()
  const dialog = page.getByRole(role, { name: title })
  await dialog.waitFor()
  return dialog
}

async function clickBackdrop() {
  await page.mouse.click(4, 4)
  // Primer closes from the click handler; give any queued work a chance to run.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 50)))
}

describe("CanvasDialog dismissal in a real browser", () => {
  beforeAll(async () => {
    server = await createServer({
      configFile: false,
      root,
      cacheDir: fileURLToPath(
        new URL("../../node_modules/.vite-dialog-dismissal", import.meta.url),
      ),
      logLevel: "error",
      plugins: [react()],
      resolve: { alias: viteAliases, dedupe: ["react", "react-dom"] },
      server: { host: "127.0.0.1", port: 0 },
    })
    await server.listen()
    browser = await chromium.launch({
      executablePath: process.env.REPLICA_CHROMIUM_PATH || undefined,
      chromiumSandbox: process.env.REPLICA_CHROMIUM_NO_SANDBOX !== "1",
    })
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    await server?.close()
  }, 30_000)

  beforeEach(async () => {
    if (page?.isClosed() === false) await page.close()
    page = await browser.newPage()
    page.on("pageerror", (error) => {
      throw error
    })
  })

  it("returns from Prototype Details editing on Escape instead of closing", async () => {
    const dialog = await open("editing", "Edit details", "alertdialog")
    await page.getByRole("textbox", { name: "Draft" }).fill("Unsaved")
    await page.keyboard.press("Escape")
    await dialog.waitFor({ state: "detached" })
    expect(await events()).toEqual(["escape"])
  })

  it("keeps a protected dialog and its draft open after a backdrop click", async () => {
    const dialog = await open("protected", "Protected")
    await page.getByRole("textbox", { name: "Draft" }).fill("Unsaved")
    await clickBackdrop()
    expect(await dialog.isVisible()).toBe(true)
    expect(await page.getByRole("textbox", { name: "Draft" }).inputValue()).toBe("Unsaved")
    expect(await events()).toEqual([])

    await page.getByRole("button", { name: "Close" }).click()
    await dialog.waitFor({ state: "detached" })
    expect(await events()).toEqual(["close"])
  })

  it("still closes an unprotected dialog from its backdrop", async () => {
    const dialog = await open("dismissible", "Dismissible")
    await clickBackdrop()
    await dialog.waitFor({ state: "detached" })
    expect(await events()).toEqual(["close"])
  })

  it("closes only an open nested menu on Escape", async () => {
    const dialog = await open("menu", "With menu")
    await page.getByRole("button", { name: "Choose" }).click()
    const menu = page.getByRole("menu")
    await menu.waitFor()
    await page.keyboard.press("Escape")
    await menu.waitFor({ state: "detached" })
    expect(await dialog.isVisible()).toBe(true)
    expect(await events()).toEqual([])

    await page.keyboard.press("Escape")
    await dialog.waitFor({ state: "detached" })
    expect(await events()).toEqual(["close"])
  })

  it("discards unsaved creation details on Escape and keeps them while sending", async () => {
    await page.goto(`${server.resolvedUrls.local[0]}#creation`)
    await page
      .getByRole("textbox", { name: "What should we create?" })
      .fill("Help pet owners book a stay.")
    const details = page.getByRole("dialog", { name: "Add details (optional)" })
    const audience = page.getByRole("textbox", { name: "Who is this for?" })

    await page.getByRole("button", { name: "Add details" }).click()
    await audience.fill("Discarded audience")
    await page.keyboard.press("Escape")
    await details.waitFor({ state: "detached" })
    await page.getByRole("button", { name: "Add details" }).click()
    expect(await audience.inputValue()).toBe("")

    await audience.fill("Pet owners")
    await page.evaluate(() => window.setCreationBusy(true))
    const close = page.getByRole("button", { name: "Close details" })
    await expect.poll(() => close.isDisabled()).toBe(true)
    await page.keyboard.press("Escape")
    await clickBackdrop()
    expect(await details.isVisible()).toBe(true)
    expect(await audience.inputValue()).toBe("Pet owners")

    await page.evaluate(() => window.setCreationBusy(false))
    await page.getByRole("button", { name: "Done" }).click()
    await details.waitFor({ state: "detached" })
    await page.getByRole("button", { name: "Create prototype" }).click()
    await expect.poll(events).toEqual(["submit:Pet owners"])
  })
})
