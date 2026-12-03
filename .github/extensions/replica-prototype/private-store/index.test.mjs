import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdir, readdir, rm, stat, utimes, writeFile } from "node:fs/promises"
import path from "node:path"
import { it } from "node:test"
import { promisify } from "node:util"

import { createPrivateStore } from "./index.mjs"

const execute = promisify(execFile)
const windows = process.platform === "win32"

async function setWindowsAcl(target, ...options) {
  await execute("icacls.exe", [target, ...options], { windowsHide: true })
}

async function makeWindowsDirectoryPrivate(directory) {
  const { stdout } = await execute(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value",
    ],
    { windowsHide: true },
  )
  const trustedSids = [stdout.trim(), "S-1-5-18", "S-1-5-32-544"]
  await setWindowsAcl(directory, "/grant:r", ...trustedSids.map((sid) => `*${sid}:(OI)(CI)F`))
  await setWindowsAcl(directory, "/inheritance:r")
}

it("serializes separate processes and recovers a process that died holding the lock", async () => {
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
  const processes = Array.from({ length: 6 }, () =>
    execute(process.execPath, ["--input-type=module", "-e", script]),
  )
  try {
    await Promise.all(processes)
    assert.equal(await store.read("counter"), 6)
    await execute(process.execPath, [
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
  } finally {
    await Promise.allSettled(processes)
    await rm(directory, { recursive: true, force: true })
  }
})

it("refuses a credential file readable by other Unix users", { skip: windows }, async (t) => {
  const directory = path.join("storage", "replica-extension-tests", randomUUID())
  t.after(() => rm(directory, { recursive: true, force: true }))
  await mkdir(directory, { recursive: true, mode: 0o700 })
  await writeFile(path.join(directory, "public"), "{}", { mode: 0o644 })
  await assert.rejects(createPrivateStore(directory).read("public"), /not private/)
})

it(
  "reads existing private Windows credentials but refuses a file granting Everyone access",
  { skip: !windows },
  async (t) => {
    const directory = path.join("storage", "replica-extension-tests", randomUUID())
    const file = path.join(directory, "credential")
    t.after(() => rm(directory, { recursive: true, force: true }))
    await mkdir(directory, { recursive: true })
    await makeWindowsDirectoryPrivate(directory)
    await writeFile(file, JSON.stringify({ paired: true }))

    assert.deepEqual(await createPrivateStore(directory).read("credential"), { paired: true })
    await setWindowsAcl(file, "/grant", "*S-1-1-0:R")
    await assert.rejects(createPrivateStore(directory).read("credential"), /not private/)
  },
)

it(
  "rejects a write before creating a file in a Windows directory granting Everyone access",
  { skip: !windows },
  async (t) => {
    const directory = path.join("storage", "replica-extension-tests", randomUUID())
    t.after(() => rm(directory, { recursive: true, force: true }))
    await mkdir(directory, { recursive: true })
    await makeWindowsDirectoryPrivate(directory)
    const store = createPrivateStore(directory)
    await store.write("credential", { paired: true })
    assert.deepEqual(await store.read("credential"), { paired: true })
    await store.remove("credential")
    await setWindowsAcl(directory, "/grant", "*S-1-1-0:R")
    const old = new Date(Date.now() - 60_000)
    await utimes(directory, old, old)
    const before = (await stat(directory)).mtimeMs

    await assert.rejects(store.write("credential", { paired: true }), /directory is not private/)
    assert.deepEqual(await readdir(directory), [])
    assert.equal((await stat(directory)).mtimeMs, before)
  },
)
