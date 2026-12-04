import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdir, mkdtemp, readdir, rm, stat, symlink, utimes, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { it } from "node:test"
import { promisify } from "node:util"

import { createPrivateStore } from "./index.mjs"

const execute = promisify(execFile)
const windows = process.platform === "win32"

async function setWindowsAcl(target, ...options) {
  await execute("icacls.exe", [target, ...options], { windowsHide: true })
}

async function createWindowsTestDirectory(t) {
  const directory = await mkdtemp(path.join(homedir(), "replica-private-store-test-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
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
  const user = `*${stdout.trim()}`
  const trusted = [user, "*S-1-5-18", "*S-1-5-32-544"]
  await setWindowsAcl(directory, "/grant", ...trusted.map((sid) => `${sid}:(OI)(CI)F`))
  await setWindowsAcl(directory, "/inheritance:r")
  return user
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
    const directory = await createWindowsTestDirectory(t)
    const file = path.join(directory, "credential")
    await makeWindowsDirectoryPrivate(directory)
    await writeFile(file, JSON.stringify({ paired: true }))

    assert.deepEqual(await createPrivateStore(directory).read("credential"), { paired: true })
    await setWindowsAcl(file, "/grant", "*S-1-1-0:R")
    await assert.rejects(createPrivateStore(directory).read("credential"), /not private/)
  },
)

for (const [access, grant] of [
  ["read access", "R"],
  ["inherited file access", "(OI)(IO)R"],
]) {
  it(
    `rejects a write before creating a file in a Windows directory granting Everyone ${access}`,
    { skip: !windows },
    async (t) => {
      const directory = await createWindowsTestDirectory(t)
      await makeWindowsDirectoryPrivate(directory)
      const store = createPrivateStore(directory)
      await store.write("credential", { paired: true })
      assert.deepEqual(await store.read("credential"), { paired: true })
      await store.remove("credential")
      await setWindowsAcl(directory, "/grant", `*S-1-1-0:${grant}`)
      const old = new Date(Date.now() - 60_000)
      await utimes(directory, old, old)
      const before = (await stat(directory)).mtimeMs

      await assert.rejects(store.write("credential", { paired: true }), /directory is not private/)
      assert.deepEqual(await readdir(directory), [])
      assert.equal((await stat(directory)).mtimeMs, before)
    },
  )
}

for (const [layout, grants] of [
  [
    "only SYSTEM and Administrators inherit access",
    (user) => [`${user}:F`, "*S-1-5-18:(OI)(CI)F", "*S-1-5-32-544:(OI)(CI)F"],
  ],
  [
    "the current user has separate file and directory inheritance",
    (user) => [`${user}:F`, `${user}:(OI)(IO)M`, `${user}:(CI)(IO)F`],
  ],
  [
    "the directory grants access to CREATOR OWNER",
    (user) => [`${user}:(OI)(CI)F`, "*S-1-3-0:(OI)(CI)(IO)F"],
  ],
]) {
  it(`rejects a Windows credential write when ${layout}`, { skip: !windows }, async (t) => {
    const fixture = await createWindowsTestDirectory(t)
    const user = await makeWindowsDirectoryPrivate(fixture)
    assert.equal(await createPrivateStore(fixture).read("credential"), null)

    const directory = path.join(fixture, "store")
    await mkdir(directory)
    await setWindowsAcl(directory, "/grant", ...grants(user))
    await setWindowsAcl(directory, "/inheritance:r")

    const store = createPrivateStore(directory)
    await assert.rejects(store.write("credential", { paired: true }), /directory is not private/)
    assert.deepEqual(await readdir(directory), [])
  })
}

it(
  "persists private Windows credentials without relying on the parent SystemRoot or PATH",
  { skip: !windows },
  async (t) => {
    const directory = await createWindowsTestDirectory(t)
    await makeWindowsDirectoryPrivate(directory)
    const pathMarker = "unused-parent-path"

    await execute(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import assert from "node:assert/strict";
         import childProcess from "node:child_process";
         import { randomBytes } from "node:crypto";
         import { syncBuiltinESMExports } from "node:module";
         import { basename, isAbsolute } from "node:path";
         import { promisify } from "node:util";

         const { execFile } = childProcess;
         const execute = promisify(execFile);
         let verifier;
         childProcess.execFile = Object.assign(execFile.bind(childProcess), {
           [promisify.custom](file, args, options) {
             if (basename(file).toLowerCase() === "powershell.exe") verifier ??= { file, options };
             return execute(file, args, options);
           },
         });
         syncBuiltinESMExports();

         // Node's Windows entropy provider needs the real system path at initialization.
         randomBytes(16);
         process.env.SystemRoot = ${JSON.stringify(path.join(directory, "missing-windows-root"))};
         process.env.PATH = ${JSON.stringify(path.join(directory, pathMarker))};
         const { createPrivateStore } = await import(${JSON.stringify(new URL("./index.mjs", import.meta.url).href)});
         const store = createPrivateStore(${JSON.stringify(directory)});
         await store.write("credential", { paired: true });
         assert.deepEqual(await store.read("credential"), { paired: true });

         // Inspect a real child: Windows can supply a PATH missing from the launch options.
         assert.ok(verifier && isAbsolute(verifier.file), "No absolute PowerShell verifier launch observed.");
         const { stdout } = await execute(
           verifier.file,
           ["-NoProfile", "-NonInteractive", "-Command", "[Console]::WriteLine($env:PATH)"],
           verifier.options,
         );
         assert.ok(!stdout.toLowerCase().includes(${JSON.stringify(pathMarker)}), "PowerShell inherited the parent PATH.");`,
      ],
      { timeout: 45_000 },
    )
  },
)

it(
  "writes under a readable Windows ancestor but not one allowing Everyone to delete children",
  { skip: !windows },
  async (t) => {
    const ancestor = await createWindowsTestDirectory(t)
    await makeWindowsDirectoryPrivate(ancestor)
    const directory = path.join(ancestor, "store")
    const store = createPrivateStore(directory)
    await store.write("credential", { paired: true })
    assert.deepEqual(await store.read("credential"), { paired: true })

    await setWindowsAcl(ancestor, "/grant", "*S-1-1-0:RX")
    await store.write("credential", { paired: false })
    assert.deepEqual(await store.read("credential"), { paired: false })
    await store.remove("credential")

    await setWindowsAcl(ancestor, "/grant", "*S-1-1-0:(DC)")
    await assert.rejects(store.write("credential", { paired: true }), /directory is not private/)
    assert.deepEqual(await readdir(directory), [])
  },
)

it(
  "refuses a credential store reached through a Windows junction",
  { skip: !windows },
  async (t) => {
    const fixture = await createWindowsTestDirectory(t)
    await makeWindowsDirectoryPrivate(fixture)
    const parent = path.join(fixture, "parent")
    const directory = path.join(parent, "store")
    const record = { paired: true }
    await createPrivateStore(directory).write("credential", record)
    const junction = path.join(fixture, "junction")
    await symlink(parent, junction, "junction")

    const redirected = createPrivateStore(path.join(junction, "store"))
    await assert.rejects(redirected.read("credential"), /directory is not private/)
    await assert.rejects(redirected.write("other", record), /directory is not private/)
    assert.deepEqual(await readdir(directory), ["credential"])
  },
)
