#!/usr/bin/env node
import path from "node:path"
import { fileURLToPath } from "node:url"

import { openUrl } from "./lib/launch.mjs"
import { createWelcomeServer } from "./lib/server.mjs"
import { readSource } from "./lib/source.mjs"

const HOST = "127.0.0.1"
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const firstPort = Number(process.env.PORT ?? 4310)
const shouldOpen = process.env.REPLICA_WELCOME_OPEN !== "0" && !process.argv.includes("--no-open")

const { baseBranch, download } = readSource(repoRoot)
const server = createWelcomeServer({ repoRoot, baseBranch, download })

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
      download
        ? `Running from a copy npx downloaded. Steps that need a Git checkout ask your agent to clone Replica to ${download.cloneTo} first.`
        : baseBranch
          ? `Prompts start new work from the ${baseBranch} branch.`
          : "This checkout isn't on a branch, so prompts use it as it is.",
    )
    console.log("Press Ctrl+C to stop.")
    if (shouldOpen) openUrl(url).catch(() => console.log("Open the URL above in your browser."))
  })
}

listen(firstPort, 10)
