#!/usr/bin/env node
import path from "node:path"
import { randomBytes } from "node:crypto"
import { fileURLToPath } from "node:url"

import { openUrl } from "./lib/launch.mjs"
import { createWelcomeServer } from "./lib/server.mjs"
import { readSource } from "./lib/source.mjs"

const HOST = "127.0.0.1"
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const firstPort = Number(process.env.PORT ?? 4310)
const shouldOpen = process.env.REPLICA_WELCOME_OPEN !== "0" && !process.argv.includes("--no-open")

export function listen(server, port, attemptsLeft, { host = HOST, onListening, onError } = {}) {
  server.once("listening", () => {
    server.off("error", handleError)
    onListening?.()
  })

  const handleError = (error) => {
    if (error.code === "EADDRINUSE" && attemptsLeft > 0) {
      attemptsLeft -= 1
      port += 1
      server.listen(port, host)
      return
    }
    onError?.(error)
  }
  server.on("error", handleError)
  server.listen(port, host)
}

function start() {
  const { baseBranch, download } = readSource(repoRoot)
  const authorizationToken = randomBytes(32).toString("base64url")
  const server = createWelcomeServer({ repoRoot, baseBranch, download, authorizationToken })
  listen(server, firstPort, 10, {
    onError(error) {
      console.error(`Replica Welcome couldn't start: ${error.message}`)
      process.exit(1)
    },
    onListening() {
      const { port } = server.address()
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
      const authorizedUrl = `${url}/#authorization=${authorizationToken}`
      if (shouldOpen) {
        openUrl(authorizedUrl).catch(() =>
          console.log(`Open this private URL in your browser: ${authorizedUrl}`),
        )
      } else {
        console.log(`Open this private URL in your browser: ${authorizedUrl}`)
      }
    },
  })
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) start()
