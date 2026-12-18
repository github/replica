import { access, copyFile, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, expect, it, onTestFinished, vi } from "vitest"

const launch = vi.hoisted(() => vi.fn())
vi.mock("playwright", () => ({ chromium: { launch } }))

import { annotateScreenshot } from "./index"

const source = new URL("../../.storybook/preview-fixtures/templates/welcome.png", import.meta.url)
const rendered = Buffer.from("rendered PNG")

function mockChromium() {
  const documents: string[] = []
  const page = {
    setContent: vi.fn((content: string) => {
      documents.push(content)
      return Promise.resolve()
    }),
    locator: () => ({ evaluate: vi.fn(() => Promise.resolve(53)) }),
    screenshot: vi.fn(async (options: { path?: string }) => {
      if (options.path) await writeFile(options.path, rendered)
      return rendered
    }),
  }
  const context = {
    newPage: vi.fn(() => Promise.resolve(page)),
    close: vi.fn(() => Promise.resolve()),
  }
  launch.mockResolvedValue({
    newContext: vi.fn(() => Promise.resolve(context)),
    close: vi.fn(() => Promise.resolve()),
  })
  return { documents }
}

describe("annotateScreenshot()", () => {
  it("writes a same-size PNG copy without changing the source", async () => {
    const root = await mkdtemp(join(tmpdir(), "replica-annotate-screenshot-"))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const outputPath = join(root, "welcome-annotated.png")
    const original = await readFile(source)
    const { documents } = mockChromium()

    await annotateScreenshot({
      sourcePath: source.pathname,
      outputPath,
      label: "Search <results>",
      labelPosition: { x: 900, y: 80 },
      target: { x: 700, y: 30, width: 120, height: 40 },
    })

    const width = original.readUInt32BE(16)
    const height = original.readUInt32BE(20)
    expect(await readFile(source)).toEqual(original)
    expect(await readFile(outputPath)).toEqual(rendered)
    expect(documents[1]).toContain(`width: ${width}px; height: ${height}px`)
    expect(documents[1]).toContain("Search &#60;results&#62;")
    expect(documents[1]).not.toContain("Search <results>")
  })

  it("does not write through an output link to the source", async () => {
    const root = await mkdtemp(join(tmpdir(), "replica-annotate-screenshot-"))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const sourcePath = join(root, "original.png")
    const outputPath = join(root, "annotated.png")
    await copyFile(source, sourcePath)
    const original = await readFile(sourcePath)
    await symlink(sourcePath, outputPath)
    mockChromium()

    await expect(
      annotateScreenshot({
        sourcePath,
        outputPath,
        label: "Linked output",
        labelPosition: { x: 900, y: 80 },
        target: { x: 700, y: 30, width: 120, height: 40 },
      }),
    ).rejects.toThrow("The annotated copy must be a new file.")

    expect(await readFile(sourcePath)).toEqual(original)
  })

  it("refuses to overwrite the original screenshot", async () => {
    const sourcePath = source.pathname
    const original = await readFile(source)

    await expect(
      annotateScreenshot({
        sourcePath,
        outputPath: sourcePath,
        label: "Do not overwrite",
        labelPosition: { x: 10, y: 10 },
        target: { x: 50, y: 50, width: 10, height: 10 },
      }),
    ).rejects.toThrow("The annotated copy must not overwrite its source.")

    expect(launch).not.toHaveBeenCalled()
    await access(source)
    expect(await readFile(source)).toEqual(original)
  })

  it("rejects a target outside the source image before starting Chromium", async () => {
    const original = await readFile(source)
    const width = original.readUInt32BE(16)
    const height = original.readUInt32BE(20)

    await expect(
      annotateScreenshot({
        sourcePath: source.pathname,
        outputPath: join(tmpdir(), "outside-target.png"),
        label: "Outside",
        labelPosition: { x: 10, y: 10 },
        target: { x: width - 1, y: height - 1, width: 10, height: 10 },
      }),
    ).rejects.toThrow("The callout target must be within the screenshot.")

    expect(launch).not.toHaveBeenCalled()
  })
})
