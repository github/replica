import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname, extname, resolve } from "node:path"

import { chromium } from "playwright"

import { routeScreenshotCallout } from "../route-screenshot-callout/index.ts"
import type { ScreenshotAnnotation, ScreenshotPoint } from "./types.ts"

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const labelHeight = 28
const horizontalPadding = 8
const fontSize = 14

function escapeXml(value: string) {
  return value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`)
}

function validatePoint(point: ScreenshotPoint, name: string) {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new Error(`${name} coordinates must be finite.`)
  }
}

function validateTarget(target: ScreenshotAnnotation["target"]) {
  validatePoint(target, "Target")
  if (
    !Number.isFinite(target.width) ||
    !Number.isFinite(target.height) ||
    target.width <= 0 ||
    target.height <= 0
  ) {
    throw new Error("Target bounds must have finite, positive dimensions.")
  }
}

export async function annotateScreenshot({
  sourcePath,
  outputPath,
  label,
  labelPosition,
  target,
}: ScreenshotAnnotation) {
  const source = resolve(sourcePath)
  const destination = resolve(outputPath)
  if (source === destination) throw new Error("The annotated copy must not overwrite its source.")
  if (extname(destination).toLowerCase() !== ".png") {
    throw new Error("The annotated copy must use a .png filename.")
  }
  if (!label.trim() || /[\r\n]/.test(label)) {
    throw new Error("The callout label must be a non-empty single line.")
  }
  validatePoint(labelPosition, "Label")
  validateTarget(target)
  if (labelPosition.x < 0 || labelPosition.y < 0) {
    throw new Error("The label position must be within the screenshot.")
  }

  const image = await readFile(source)
  if (image.length < 24 || !image.subarray(0, pngSignature.length).equals(pngSignature)) {
    throw new Error("The source screenshot must be a PNG image.")
  }
  const width = image.readUInt32BE(16)
  const height = image.readUInt32BE(20)
  if (width === 0 || height === 0) throw new Error("The source screenshot has invalid dimensions.")
  if (
    target.x < 0 ||
    target.y < 0 ||
    target.x + target.width > width ||
    target.y + target.height > height
  ) {
    throw new Error("The callout target must be within the screenshot.")
  }

  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 1,
    })
    try {
      const page = await context.newPage()
      await page.setContent(`<canvas id="measure"></canvas>`, { waitUntil: "load" })
      const textWidth = await page
        .locator("#measure")
        .evaluate<number, string>(async (element, text) => {
          await element.ownerDocument.fonts.ready
          const canvasContext = (element as HTMLCanvasElement).getContext("2d")
          if (!canvasContext) throw new Error("Could not measure the screenshot annotation font.")
          canvasContext.font = "500 14px system-ui, sans-serif"
          return canvasContext.measureText(text).width
        }, label)
      const box = {
        x: labelPosition.x,
        y: labelPosition.y,
        width: Math.ceil(textWidth) + horizontalPadding * 2,
        height: labelHeight,
      }
      if (box.x + box.width > width || box.y + box.height > height) {
        throw new Error("The callout label must fit within the screenshot.")
      }
      const route = routeScreenshotCallout(box, target)
      const escapedLabel = escapeXml(label)
      const document = `<!doctype html>
<html>
  <head>
    <style>
      html, body { width: ${width}px; height: ${height}px; margin: 0; overflow: hidden; }
      #frame { position: relative; width: ${width}px; height: ${height}px; }
      #source, #annotation { position: absolute; inset: 0; width: ${width}px; height: ${height}px; }
    </style>
  </head>
  <body>
    <div id="frame">
      <img id="source" src="data:image/png;base64,${image.toString("base64")}" />
      <svg id="annotation" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">
        <path d="${route.path}" fill="none" stroke="#580A82" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
        <path d="${route.arrowhead}" fill="#580A82" />
        <rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="8" fill="#580A82" />
        <text x="${box.x + box.width / 2}" y="${box.y + box.height / 2}" dominant-baseline="central" text-anchor="middle" fill="#fff" font-family="system-ui, sans-serif" font-size="${fontSize}" font-weight="500">${escapedLabel}</text>
      </svg>
    </div>
  </body>
</html>`
      await page.setContent(document, { waitUntil: "load" })
      await page
        .locator("#source")
        .evaluate((imageElement) => (imageElement as HTMLImageElement).decode())
      await mkdir(dirname(destination), { recursive: true })
      const annotated = await page.screenshot({ animations: "disabled" })
      try {
        // Exclusive creation refuses existing files and links, so the source cannot be overwritten.
        await writeFile(destination, annotated, { flag: "wx" })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") {
          throw new Error("The annotated copy must be a new file.", { cause: error })
        }
        throw error
      }
    } finally {
      await context.close()
    }
  } finally {
    await browser.close()
  }
}
