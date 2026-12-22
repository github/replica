import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { chromium } from "playwright"
import { describe, expect, it, onTestFinished } from "vitest"

import { annotateScreenshot } from "./index.ts"

async function withPage(callback) {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({
      viewport: { width: 160, height: 40 },
      deviceScaleFactor: 1,
    })
    return await callback(page)
  } finally {
    await browser.close()
  }
}

describe("annotateScreenshot()", () => {
  it("leaves the target untouched when the label sits right next to it", async () => {
    const root = await mkdtemp(join(tmpdir(), "replica-annotate-screenshot-"))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const sourcePath = join(root, "source.png")
    const outputPath = join(root, "annotated.png")
    await writeFile(
      sourcePath,
      await withPage(async (page) => {
        await page.setContent(`<body style="margin: 0; background: #fff"></body>`)
        return page.screenshot()
      }),
    )

    await annotateScreenshot({
      sourcePath,
      outputPath,
      label: "Name",
      labelPosition: { x: 61, y: 0 },
      target: { x: 20, y: 8, width: 40, height: 12 },
    })

    const image = (await readFile(outputPath)).toString("base64")
    const insideTarget = await withPage(async (page) => {
      await page.setContent(`<img src="data:image/png;base64,${image}" />`)
      return page.locator("img").evaluate(async (element) => {
        await element.decode()
        const canvas = document.createElement("canvas")
        canvas.width = element.naturalWidth
        canvas.height = element.naturalHeight
        const context = canvas.getContext("2d")
        context.drawImage(element, 0, 0)
        const { data } = context.getImageData(20, 8, 40, 12)
        return data.every((channel) => channel === 255)
      })
    })
    expect(insideTarget).toBe(true)
  })
})
