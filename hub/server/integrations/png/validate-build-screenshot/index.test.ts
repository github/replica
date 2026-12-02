import { crc32, deflateSync } from "node:zlib"
import { describe, expect, it } from "vitest"

import { validateBuildScreenshot } from "."

function chunk(type: string, data: Buffer) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, "latin1"), data])
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, checksum])
}

// An 8-bit RGB image whose rows all use filter 0.
function png(width: number, height: number, rows = height) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  const pixels = Buffer.alloc(rows * (width * 3 + 1))
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

describe("validateBuildScreenshot()", () => {
  it("accepts a complete PNG with the expected width and at least the minimum height", async () => {
    await expect(validateBuildScreenshot(png(4, 3), 4, 3)).resolves.toBe(true)
  })

  it.each([
    ["the wrong width", png(5, 3)],
    ["less than the minimum height", png(4, 2)],
    ["fewer image rows than its header declares", png(4, 3, 2)],
    ["more image rows than its header declares", png(4, 3, 4)],
    ["bytes after the IEND chunk", Buffer.concat([png(4, 3), Buffer.from([0])])],
    ["no IEND chunk", png(4, 3).subarray(0, -12)],
  ])("refuses an image with %s", async (_label, bytes) => {
    await expect(validateBuildScreenshot(bytes, 4, 3)).resolves.toBe(false)
  })

  it("refuses a chunk whose checksum does not match", async () => {
    const bytes = png(4, 3)
    // The final byte belongs to IEND's checksum, so the compressed image data stays valid.
    bytes.writeUInt8(bytes.readUInt8(bytes.length - 1) ^ 0xff, bytes.length - 1)
    await expect(validateBuildScreenshot(bytes, 4, 3)).resolves.toBe(false)
  })
})
