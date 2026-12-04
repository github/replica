#!/usr/bin/env node
import { execFileSync } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { openUrl } from "./lib/launch.mjs"
import { createWelcomeServer } from "./lib/server.mjs"

const HOST = "127.0.0.1"
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const firstPort = Number(process.env.PORT ?? 4310)
const shouldOpen = process.env.REPLICA_WELCOME_OPEN !== "0" && !process.argv.includes("--no-open")

// Prompts base new work on the branch checked out now; a detached or non-Git checkout has none.
function readCurrentBranch() {
  try {
    return execFileSync("git", ["-C", repoRoot, "symbolic-ref", "--quiet", "--short", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim()
  } catch {
    return null
  }
}

const baseBranch = readCurrentBranch()
const server = createWelcomeServer({ repoRoot, baseBranch })

function listen(port, attemptsLeft) {
  server.once("error", (error) => {
    if (error.code === "EADDRINUSE" && attemptsLeft > 0) return listen(port + 1, attemptsLeft - 1)
    console.error(`Replica Welcome couldn't start: ${error.message}`)
    process.exit(1)
  })
  server.listen(port, HOST, () => {
    const url = `http://${HOST}:${port}`
    console.log(`Replica Welcome is running at ${url}`)
    console.log(
      baseBranch
        ? `Prompts start new work from the ${baseBranch} branch.`
        : "This checkout isn't on a branch, so prompts use it as it is.",
    )
    console.log("Press Ctrl+C to stop.")
    if (shouldOpen) openUrl(url).catch(() => console.log("Open the URL above in your browser."))
  })
}

listen(firstPort, 10)
