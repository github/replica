import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdir, readdir, rm, stat, symlink, utimes, writeFile } from "node:fs/promises"
import path from "node:path"
import { it } from "node:test"
import { promisify } from "node:util"

import { createPrivateStore } from "./index.mjs"
import { createWindowsTestDirectory, setWindowsAcl } from "./windows-test-directory.mjs"

const execute = promisify(execFile)
const windows = process.platform === "win32"

async function withWindowsVerifier(directory, run, values = {}) {
  // The verifier and the intercepted spawn belong only to this Node process.
  const script = `
    import assert from "node:assert/strict";
    import childProcess from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    import path from "node:path";
    import { promisify } from "node:util";

    const verifiers = [];
    const { spawn } = childProcess;
    childProcess.spawn = (file, args, options) => {
      const child = spawn(file, args, options);
      if (path.basename(file).toLowerCase() === "powershell.exe") {
        verifiers.push({ child, file, args, options });
      }
      return child;
    };
    syncBuiltinESMExports();

    try {
      await (${run})({
        ...${JSON.stringify(values)},
        assert, path, verifiers, execute: promisify(childProcess.execFile),
        directory: ${JSON.stringify(directory)},
        loadStore: async () => (await import(${JSON.stringify(new URL("./index.mjs", import.meta.url).href)})).createPrivateStore,
      });
    } finally {
      for (const { child } of verifiers) {
        if (!child.killed && child.exitCode === null && child.signalCode === null) child.kill();
      }
    }`
  await execute(process.execPath, ["--input-type=module", "-e", script], { timeout: 45_000 })
}

it("serializes separate processes and recovers a process that died holding the lock", async (t) => {
  const directory = windows
    ? (await createWindowsTestDirectory(t)).directory
    : path.join(process.cwd(), "storage/replica-extension-tests", randomUUID())
  if (!windows) {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    t.after(() => rm(directory, { recursive: true, force: true }))
  }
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
  }
})

it("refuses a credential file readable by other Unix users", { skip: windows }, async (t) => {
  const directory = path.join("storage", "replica-extension-tests", randomUUID())
  t.after(() => rm(directory, { recursive: true, force: true }))
  await mkdir(directory, { recursive: true, mode: 0o700 })
  await writeFile(path.join(directory, "public"), "{}", { mode: 0o644 })
  await assert.rejects(createPrivateStore(directory).read("public"), /not private/)
})

for (const [access, grant] of [
  ["read access", "R"],
  ["inherited file access", "(OI)(IO)R"],
]) {
  it(
    `rejects a write before creating a file in a Windows directory granting Everyone ${access}`,
    { skip: !windows },
    async (t) => {
      const { directory } = await createWindowsTestDirectory(t)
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
    const { directory: fixture, user } = await createWindowsTestDirectory(t)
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
  "reuses a private Windows verifier across stores without trusting the parent environment",
  { skip: !windows },
  async (t) => {
    const { directory } = await createWindowsTestDirectory(t)
    await withWindowsVerifier(
      directory,
      async ({ assert, path, directory, verifiers, execute, loadStore }) => {
        const { randomBytes } = await import("node:crypto")
        const { once } = await import("node:events")
        const { realpath, writeFile } = await import("node:fs/promises")

        const fixtureEnv = { ...process.env }
        const systemRoot = await realpath(String.raw`\\?\GLOBALROOT\SystemRoot`)
        const systemDirectory = path.join(systemRoot, "System32")
        const powershell = path.join(systemDirectory, "WindowsPowerShell", "v1.0")
        const untrustedPath = path.join(directory, "not the Windows installation")
        // Node's Windows entropy provider needs the real system path at initialization.
        randomBytes(16)
        process.env.SystemRoot = untrustedPath
        process.env.PATH = untrustedPath
        process.env.PSModulePath = untrustedPath
        process.env.REPLICA_TEST_PARENT_ONLY = "parent-only"

        const createPrivateStore = await loadStore()
        const credential = path.join(directory, "credential")
        await writeFile(credential, JSON.stringify({ paired: true }))
        const first = createPrivateStore(directory)
        const second = createPrivateStore(path.join(directory, "second store"))
        assert.equal(verifiers.length, 0, "The verifier started before the first check.")
        const [firstCredential] = await Promise.all([
          first.read("credential"),
          second.write("credential", { paired: false }),
        ])
        assert.deepEqual(firstCredential, { paired: true })
        assert.equal(verifiers.length, 1, "Both stores must use one PowerShell verifier.")

        const [{ child, file, args, options }] = verifiers
        assert.equal(file, path.join(powershell, "powershell.exe"))
        assert.deepEqual(args.slice(0, -1), ["-NoProfile", "-NonInteractive", "-EncodedCommand"])
        assert.ok(
          child.stdin && child.stdout,
          "The verifier must use private input and output pipes.",
        )
        assert.equal(options.env.SystemRoot, systemRoot)
        assert.equal(options.env.PATH, systemDirectory)
        assert.equal(options.env.PSModulePath, path.join(powershell, "Modules"))
        assert.equal(options.env.REPLICA_TEST_PARENT_ONLY, undefined)

        const icacls = path.join(systemDirectory, "icacls.exe")
        await execute(icacls, [credential, "/grant", "*S-1-1-0:R"], { env: fixtureEnv })
        const [, secondCredential] = await Promise.all([
          assert.rejects(first.read("credential"), /file is not private/),
          second.read("credential"),
        ])
        assert.deepEqual(secondCredential, { paired: false })
        await execute(icacls, [credential, "/remove:g", "*S-1-1-0"], { env: fixtureEnv })
        assert.deepEqual(await first.read("credential"), { paired: true })
        assert.equal(verifiers.length, 1, "Changing a file's access must not restart the verifier.")

        child.ref()
        const exited = once(child, "exit", { signal: AbortSignal.timeout(10_000) })
        child.stdin.end()
        await exited

        // Windows can inject PATH at launch when it is missing from the child environment.
        const { stdout } = await execute(
          file,
          ["-NoProfile", "-NonInteractive", "-Command", "[Console]::WriteLine($env:PATH)"],
          options,
        )
        assert.ok(
          !stdout.toLowerCase().includes(untrustedPath.toLowerCase()),
          "PowerShell inherited the parent PATH.",
        )
      },
    )
  },
)

for (const fault of ["dies", "replies with unexpected output", "never replies"]) {
  it(
    `rejects the current Windows write when its verifier ${fault} and recovers on the next write`,
    { skip: !windows },
    async (t) => {
      const { directory } = await createWindowsTestDirectory(t)
      await withWindowsVerifier(
        directory,
        async ({ assert, path, directory, verifiers, loadStore, fault }) => {
          const { readdirSync, statSync } = await import("node:fs")
          const { readdir } = await import("node:fs/promises")
          const createPrivateStore = await loadStore()
          const store = createPrivateStore(directory)
          assert.equal(await store.read("credential"), null)
          assert.equal(verifiers.length, 1, "No PowerShell verifier launch observed.")

          const [{ child }] = verifiers
          const write = child.stdin.write.bind(child.stdin)
          let bytes
          let interrupted = false
          child.stdin.write = (request, ...args) => {
            const [temporary] = readdirSync(directory)
            // Interrupt the check of the new file, not the earlier directory check.
            if (!temporary || bytes !== undefined) return write(request, ...args)
            bytes = statSync(path.join(directory, temporary)).size
            interrupted = true
            if (fault === "dies") child.kill()
            // PowerShell replies 1 to a request it cannot read.
            if (fault === "replies with unexpected output") return write("invalid\n", ...args)
            if (fault === "never replies") return true
            return write(request, ...args)
          }

          await assert.rejects(
            store.write("credential", { paired: true }),
            /Could not verify the Windows access controls/,
          )
          assert.equal(bytes, 0, "The temporary file must still be empty at verification.")
          assert.ok(interrupted, "The test did not interrupt its verifier.")
          assert.equal(verifiers.length, 1, "The failed check must not be retried.")
          assert.deepEqual(await readdir(directory), [])

          await store.write("credential", { paired: true })
          assert.deepEqual(await store.read("credential"), { paired: true })
          assert.equal(verifiers.length, 2, "The next write must start one replacement verifier.")
        },
        { fault },
      )
    },
  )
}

it(
  "writes under a readable Windows ancestor but not one allowing Everyone to delete children",
  { skip: !windows },
  async (t) => {
    const { directory: ancestor } = await createWindowsTestDirectory(t)
    const directory = path.join(ancestor, "store")
    const store = createPrivateStore(directory)
    await store.write("credential", { paired: true })
    assert.deepEqual(await store.read("credential"), { paired: true })

    await setWindowsAcl(ancestor, "/grant", "*S-1-1-0:RX")
    await store.lock("credential", () => store.write("credential", { paired: false }))
    assert.deepEqual(await store.read("credential"), { paired: false })
    await store.remove("credential")

    await setWindowsAcl(ancestor, "/grant", "*S-1-1-0:(DC)")
    await assert.rejects(store.write("credential", { paired: true }), /directory is not private/)
    await assert.rejects(
      store.lock("credential", () => assert.fail("An unsafe ancestor allowed a lock.")),
      /directory is not private/,
    )
    assert.deepEqual(await readdir(directory), [])
  },
)

it(
  "refuses a credential store reached through a Windows junction",
  { skip: !windows },
  async (t) => {
    const { directory: fixture } = await createWindowsTestDirectory(t)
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
