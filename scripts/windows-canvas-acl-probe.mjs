import childProcess from "node:child_process"
import { writeFile } from "node:fs/promises"
import { syncBuiltinESMExports } from "node:module"
import { basename, join } from "node:path"
import { promisify } from "node:util"

import { createWindowsTestDirectory } from "../.github/extensions/replica-prototype/private-store/windows-test-directory.mjs"

const original = childProcess.execFile
const execute = promisify(original)
let launch

function safeCode(error) {
  const code = error?.code
  return Number.isInteger(code) || (typeof code === "string" && /^E[A-Z0-9_]{2,30}$/.test(code))
    ? code
    : null
}

function reportFailure(label, error) {
  console.error(JSON.stringify({ label, code: safeCode(error) }))
  process.exitCode = 1
}

function report(label, start, result, error) {
  const stages = (result.stdout ?? "").match(/REPLICA_PROBE_[A-Z_]+/g) ?? []
  console.log(
    JSON.stringify({
      label,
      elapsedMs: Date.now() - start,
      ok: !error,
      code: safeCode(error),
      signal: error?.signal ?? null,
      killed: error?.killed ?? false,
      stderrBytes: (result.stderr ?? "").length,
      stages,
    }),
  )
}

childProcess.execFile = Object.assign(original.bind(childProcess), {
  async [promisify.custom](file, args, options) {
    if (basename(file).toLowerCase() !== "powershell.exe" || !args.includes("-EncodedCommand"))
      return execute(file, args, options)
    launch = { file, args, options }
    const start = Date.now()
    try {
      const result = await execute(file, args, options)
      report("shipped-verifier", start, result)
      return result
    } catch (error) {
      report("shipped-verifier", start, error, error)
      throw error
    }
  },
})
syncBuiltinESMExports()

async function probe(label, script, options) {
  const args = [...launch.args.slice(0, -1), Buffer.from(script, "utf16le").toString("base64")]
  const start = Date.now()
  try {
    report(label, start, await execute(launch.file, args, options))
    return true
  } catch (error) {
    report(label, start, error, error)
    return false
  }
}

console.log(`Node ${process.version} on ${process.platform}`)
const cleanup = []
let stage = "setup"
try {
  const { assertWindowsStoreAcl } = await import(
    "../.github/extensions/replica-prototype/assert-windows-store-acl/index.mjs"
  )
  const { directory } = await createWindowsTestDirectory({ after: (action) => cleanup.push(action) })
  const file = join(directory, "synthetic.json")
  await writeFile(file, "{}")
  stage = "launch"
  try {
    await assertWindowsStoreAcl(directory, { path: file })
  } catch {
    process.exitCode = 1
  }
  if (!launch) throw new Error("No verifier launch was observed.")

  stage = "probe"
  const script = Buffer.from(launch.args.at(-1), "base64").toString("utf16le")
  const marker = (stage) => `[Console]::WriteLine('REPLICA_PROBE_${stage}')`
  const traced =
    `${marker("SCRIPT_STARTED")}\n` +
    script
      .replace(
        /^\$directory = Get-Item [^\n]+$/m,
        (line) => `${marker("DIRECTORY_START")}\n${line}\n${marker("DIRECTORY_END")}`,
      )
      .replace(
        "  $security = $item.GetAccessControl()",
        (line) => `  ${marker("ACL_START")}\n${line}\n  ${marker("ACL_END")}`,
      )
  const bounded = { ...launch.options, timeout: 25_000 }
  await probe("powershell-start", marker("SCRIPT_STARTED"), bounded)
  const privateEnvironmentPass = await probe("traced-restricted", traced, bounded)
  if (!privateEnvironmentPass) {
    await probe("traced-with-host-environment", traced, {
      ...bounded,
      env: { ...process.env, ...launch.options.env },
    })
  }
} catch (error) {
  reportFailure(stage, error)
} finally {
  for (const action of cleanup.reverse()) {
    try {
      await action()
    } catch (error) {
      reportFailure("cleanup", error)
    }
  }
}
