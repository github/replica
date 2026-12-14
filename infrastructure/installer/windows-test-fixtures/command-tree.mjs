import { spawn } from "node:child_process"
import { once } from "node:events"
import { existsSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { setTimeout } from "node:timers/promises"

const [role, directory, leaderExitCode] = process.argv.slice(2)
const script = process.argv[1]

if (role === "command") {
  const parent = spawn(process.execPath, [script, "exiting-parent", directory], {
    stdio: ["ignore", "ignore", "inherit"],
  })
  const [code] = await once(parent, "exit")
  if (code !== 0) throw new Error("The intermediate parent fixture failed.")
} else if (role === "exiting-parent") {
  // Do not make the grandchild's lifetime depend on its Node parent or open output handles.
  spawn(process.execPath, [script, "grandchild", directory], {
    detached: true,
    stdio: "ignore",
  }).unref()
}

if (role !== "exiting-parent") {
  const pidFile = join(directory, `${role}.pid`)
  writeFileSync(`${pidFile}.new`, String(process.pid))
  renameSync(`${pidFile}.new`, pidFile)
  const keepAlive = join(
    directory,
    leaderExitCode === undefined ? "keep-alive" : "keep-leader-alive",
  )
  const deadline = Date.now() + 60_000
  while (existsSync(keepAlive) && Date.now() < deadline) await setTimeout(50)
  if (leaderExitCode !== undefined) process.exitCode = Number(leaderExitCode)
}
