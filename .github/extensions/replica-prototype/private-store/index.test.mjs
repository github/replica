import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { chmod, mkdir, readFile, rm, utimes, writeFile } from "node:fs/promises"
import path from "node:path"
import { it } from "node:test"
import { promisify } from "node:util"

import { createPrivateStore } from "./index.mjs"

const exec = promisify(execFile)
const windows = process.platform === "win32"

it("serializes processes and recovers abandoned Unix locks", { skip: windows }, async () => {
  const directory = path.join(process.cwd(), "storage/replica-extension-tests", randomUUID())
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const store = createPrivateStore(directory)
  const script = `
    import { createPrivateStore } from ${JSON.stringify(new URL("./index.mjs", import.meta.url).href)};
    const store = createPrivateStore(${JSON.stringify(directory)});
    await store.lock("counter", async () => {
      const count = await store.read("counter") || 0;
      await new Promise(resolve => setTimeout(resolve, 20));
      await store.write("counter", count + 1);
    });
  `
  try {
    await Promise.all(
      Array.from({ length: 6 }, () =>
        exec(process.execPath, ["--input-type=module", "-e", script]),
      ),
    )
    assert.equal(await store.read("counter"), 6)
    await exec(process.execPath, [
      "--input-type=module",
      "-e",
      `import { createPrivateStore } from ${JSON.stringify(new URL("./index.mjs", import.meta.url).href)};
       await createPrivateStore(${JSON.stringify(directory)}).lock("counter", () => process.exit(0));`,
    ])
    await store.lock("counter", () => store.write("counter", 7))
    assert.equal(await store.read("counter"), 7)
    await mkdir(path.join(directory, "counter.lock"))
    await writeFile(path.join(directory, "counter.lock/owner"), "")
    await mkdir(path.join(directory, "counter.lock/reaper"))
    const old = new Date(Date.now() - 120_000)
    await utimes(path.join(directory, "counter.lock"), old, old)
    await utimes(path.join(directory, "counter.lock/owner"), old, old)
    await utimes(path.join(directory, "counter.lock/reaper"), old, old)
    await store.lock("counter", () => store.write("counter", 8))
    assert.equal(await store.read("counter"), 8)
    const publicFile = path.join(directory, "public")
    await writeFile(publicFile, "{}")
    await chmod(publicFile, 0o644)
    await assert.rejects(store.read("public"), /not private/)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it("persists JSON and rejects Everyone access on Windows", { skip: !windows }, async () => {
  const fixture = path.join("storage", "replica-extension-tests", randomUUID())
  const directory = path.join(fixture, "credentials")
  await mkdir(fixture, { recursive: true })
  try {
    const { stdout } = await exec("whoami.exe", ["/user", "/fo", "csv", "/nh"])
    const user = stdout.match(/"(S-1-\d+(?:-\d+)+)"/)?.[1]
    assert.ok(user, "Windows must report the current user's SID")
    await exec("icacls.exe", [
      fixture,
      "/inheritance:r",
      "/grant:r",
      `*${user}:(OI)(CI)F`,
      "*S-1-5-18:(OI)(CI)F",
      "*S-1-5-32-544:(OI)(CI)F",
    ])

    const key = "profile"
    const file = path.join(directory, key)
    const original = { revision: 1 }
    const updated = { revision: 2 }
    const store = createPrivateStore(directory)
    await store.lock(key, () => store.write(key, original))
    const reopened = createPrivateStore(directory)
    await reopened.lock(key, async () => {
      assert.deepEqual(await reopened.read(key), original)
      await reopened.write(key, updated)
    })
    assert.deepEqual(JSON.parse(await readFile(file, "utf8")), updated)

    await exec("icacls.exe", [file, "/grant", "*S-1-1-0:R"])
    await assert.rejects(store.read(key), /not private/)

    await exec("icacls.exe", [directory, "/grant", "*S-1-1-0:RX"])
    await assert.rejects(store.write("other", { fixture: true }), /not private/)
  } finally {
    await rm(fixture, { recursive: true, force: true })
  }
})
