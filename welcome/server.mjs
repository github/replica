import path from "node:path"
import { fileURLToPath } from "node:url"

import { openUrl } from "./lib/launch.mjs"
import { createWelcomeServer } from "./lib/server.mjs"

const HOST = "127.0.0.1"
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const firstPort = Number(process.env.PORT ?? 4310)
const shouldOpen = process.env.REPLICA_WELCOME_OPEN !== "0" && !process.argv.includes("--no-open")

const server = createWelcomeServer({ repoRoot })

function listen(port, attemptsLeft) {
  server.once("error", (error) => {
    if (error.code === "EADDRINUSE" && attemptsLeft > 0) return listen(port + 1, attemptsLeft - 1)
    console.error(`Replica Welcome couldn't start: ${error.message}`)
    process.exit(1)
  })
  server.listen(port, HOST, () => {
    const url = `http://${HOST}:${port}`
    console.log(`Replica Welcome is running at ${url}`)
    console.log("Press Ctrl+C to stop.")
    if (shouldOpen) openUrl(url).catch(() => console.log("Open the URL above in your browser."))
  })
}

listen(firstPort, 10)
