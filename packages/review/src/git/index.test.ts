import { execFileSync } from "node:child_process"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

import { gitSettings, readBlobs } from "./index.ts"

const folders: string[] = []

afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })))
})

function git(cwd: string, args: string[], input?: Buffer | string) {
  return execFileSync("git", args, { cwd, input, env: { ...process.env, ...gitSettings } })
}

async function* chunks(...parts: Buffer[]) {
  yield* parts
}

async function read(output: AsyncIterable<Buffer>) {
  const blobs: Buffer[] = []
  for await (const blob of readBlobs(output)) blobs.push(blob)
  return blobs
}

describe("readBlobs", () => {
  it("reads each file Git sends, however its output is split", async () => {
    const repository = await realpath(await mkdtemp(join(tmpdir(), "review-git-")))
    folders.push(repository)
    git(repository, ["init", "-q"])
    const files = [
      Buffer.alloc(0),
      Buffer.from([0x00, 0x0a, 0xff, 0x0d, 0x0a]),
      Buffer.from("text\n"),
    ]
    const oids = files.map((file) =>
      git(repository, ["hash-object", "-w", "--stdin"], file).toString().trim(),
    )
    const output = git(repository, ["cat-file", "--batch"], oids.map((oid) => `${oid}\n`).join(""))

    expect(await read(chunks(...Array.from(output, (byte) => Buffer.from([byte]))))).toEqual(files)
    for (let split = 0; split <= output.length; split++) {
      const parts = [output.subarray(0, split), output.subarray(split)]
      expect(await read(chunks(...parts)), `split at byte ${split}`).toEqual(files)
    }
  })
})
