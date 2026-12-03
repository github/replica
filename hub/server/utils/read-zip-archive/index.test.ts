import { describe, expect, it } from "vitest"

import { createZipArchive } from "../../test/create-zip-archive/index.ts"
import { ZipArchiveError } from "./errors.ts"
import { readZipArchive } from "./index.ts"

const limits = {
  maximumEntries: 10,
  maximumEntryBytes: () => 1_000,
  maximumTotalBytes: 2_000,
}

describe("readZipArchive", () => {
  it("reads stored and deflated regular files and skips directories", () => {
    const archive = createZipArchive([
      { name: "dist/", mode: 0o040755 },
      { name: "dist/index.html", bytes: "<h1>Hi</h1>" },
      { name: "templates.json", bytes: "{}", method: 0 },
    ])

    expect(
      readZipArchive(archive, limits).map(({ name, read }) => [name, read().toString()]),
    ).toEqual([
      ["dist/index.html", "<h1>Hi</h1>"],
      ["templates.json", "{}"],
    ])
  })

  it.each([
    ["symbolic links", [{ name: "dist/link", bytes: "/etc/passwd", mode: 0o120777 }]],
    ["encrypted entries", [{ name: "dist/a", bytes: "a", flags: 0x801 }]],
    [
      "duplicate names",
      [
        { name: "dist/a", bytes: "a" },
        { name: "dist/a", bytes: "b" },
      ],
    ],
    [
      "names that differ only by case or Unicode form",
      [
        { name: "dist/Caf\u00e9.js", bytes: "a" },
        { name: "dist/cafe\u0301.js", bytes: "b" },
      ],
    ],
    [
      "names that match only after lowercasing composes them",
      [
        { name: "dist/\u01f0.js", bytes: "a" },
        { name: "dist/J\u030c.js", bytes: "b" },
      ],
    ],
    [
      "names that match only under Unicode case folding",
      [
        { name: "dist/\u03c2.js", bytes: "a" },
        { name: "dist/\u03c3.js", bytes: "b" },
      ],
    ],
    ["oversized entries", [{ name: "dist/a", bytes: "x".repeat(1_001) }]],
    [
      "oversized totals",
      [
        { name: "dist/a", bytes: "x".repeat(1_000) },
        { name: "dist/b", bytes: "x".repeat(1_000) },
        { name: "dist/c", bytes: "x" },
      ],
    ],
    ["too many entries", Array.from({ length: 11 }, (_, index) => ({ name: `dist/${index}` }))],
  ])("rejects %s", (_label, entries) => {
    expect(() => readZipArchive(createZipArchive(entries), limits)).toThrow(ZipArchiveError)
  })

  it("rejects ZIP64 markers and corrupted data", () => {
    const zip64 = createZipArchive([{ name: "dist/a", bytes: "a" }])
    zip64.writeUInt32LE(0xffffffff, zip64.length - 6)
    expect(() => readZipArchive(zip64, limits)).toThrow("ZIP64")

    const corrupted = createZipArchive([{ name: "dist/a", bytes: "abc", method: 0 }])
    corrupted[30 + "dist/a".length] = "z".charCodeAt(0)
    const [entry] = readZipArchive(corrupted, limits)
    expect(() => entry!.read()).toThrow("checksum")

    expect(() => readZipArchive(Buffer.from("not a zip archive at all"), limits)).toThrow(
      ZipArchiveError,
    )
  })

  it("rejects a local header name that differs from the central directory name", () => {
    const archive = createZipArchive([{ name: "dist/a.js", bytes: "a" }])
    archive[30 + "dist/".length] = "b".charCodeAt(0)
    expect(() => readZipArchive(archive, limits)).toThrow("invalid local header")
  })

  it("rejects entries that inflate beyond their recorded size", () => {
    const archive = createZipArchive([{ name: "dist/a", bytes: "x".repeat(500) }])
    const central = archive.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
    archive.writeUInt32LE(10, central + 24)
    const [entry] = readZipArchive(archive, limits)
    expect(() => entry!.read()).toThrow(ZipArchiveError)
  })

  it("rejects an entry whose record lies inside another entry's data", () => {
    // dist/a stores a complete local record for dist/b, and dist/b's directory entry points at it.
    const nested = createZipArchive([{ name: "dist/b", bytes: "same", method: 0 }])
    const record = nested.subarray(0, 30 + "dist/b".length + "same".length)
    const archive = createZipArchive([
      { name: "dist/a", bytes: record, method: 0 },
      { name: "dist/b", bytes: "same", method: 0 },
    ])
    const signature = Buffer.from([0x50, 0x4b, 0x01, 0x02])
    const second = archive.indexOf(signature, archive.indexOf(signature) + 4)
    archive.writeUInt32LE(30 + "dist/a".length, second + 42)

    expect(() => readZipArchive(archive, limits)).toThrow("overlapping")
  })
})
