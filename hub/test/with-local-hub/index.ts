import { spawn } from "node:child_process"
import { once } from "node:events"
import { access, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as delay } from "node:timers/promises"
import { fileURLToPath } from "node:url"

import { getDatabaseUrl } from "../database/get-database-url"
import { seedLocalWorkspace } from "../local-smoke/seed-local-workspace"

/** Owns a disposable built Hub, including its storage and server process. */
export async function withLocalHub(
  run: (hub: {
    url: string
    root: string
    artifactDirectory: string
    prototypeRoot: string
  }) => Promise<void>,
) {
  const hubRoot = fileURLToPath(new URL("../../", import.meta.url))
  const clientDirectory = join(hubRoot, "dist/client")
  const entrypoint = join(hubRoot, "dist/server/index.js")
  try {
    await Promise.all([access(join(clientDirectory, "index.html")), access(entrypoint)])
  } catch (error) {
    throw new Error("Run npm run build:runtime before starting a local Hub test.", { cause: error })
  }
  try {
    await access(join(hubRoot, "../actions/build/node_modules/playwright/cli.js"))
  } catch (error) {
    throw new Error("Install actions/build dependencies before starting local Hub tests.", {
      cause: error,
    })
  }

  const socket = createServer()
  socket.listen(0, "127.0.0.1")
  await once(socket, "listening")
  const address = socket.address()
  await new Promise<void>((resolve, reject) =>
    socket.close((error) => (error ? reject(error) : resolve())),
  )
  if (!address || typeof address === "string") throw new Error("Could not allocate a Hub port.")
  const port = address.port
  const url = `http://localhost:${port}`
  const root = await realpath(await mkdtemp(join(tmpdir(), "replica-hub-test-")))
  try {
    const artifactDirectory = join(root, "artifacts")
    await mkdir(artifactDirectory)
    const prototypeRoot = join(root, ".local", "prototypes")
    await mkdir(prototypeRoot, { recursive: true })
    // Keep local startup from bootstrapping another prototype repository.
    await writeFile(join(prototypeRoot, ".fixture"), "")
    // macOS cannot pin directories through /proc/self/fd; this test owns the directory.
    await seedLocalWorkspace(root, artifactDirectory, { allowUnpinnedDirectory: true })
    const server = spawn(process.execPath, [entrypoint], {
      cwd: root,
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "development",
        HOST: "127.0.0.1",
        PORT: String(port),
        DATABASE_URL: getDatabaseUrl(),
        CLIENT_DIRECTORY: clientDirectory,
        HUB_LOCAL_SIGN_IN: "true",
        HUB_LOCAL_MODE: "true",
        LOCAL_PROTOTYPE_ROOT: prototypeRoot,
        LOCAL_REPLICA_BUILD_ACTION_ROOT: join(hubRoot, "../actions/build"),
        HUB_APPLICATION_ORIGIN: url,
        HUB_PREVIEW_ORIGIN: `http://preview.localhost:${port}`,
        ARTIFACT_STORAGE_PROVIDER: "filesystem",
        ARTIFACT_STORAGE_DIRECTORY: artifactDirectory,
        REPLICA_LEARNING_ROOT: join(root, "learning"),
        REPLICA_LEARNING_CLI: join(hubRoot, "../packages/learning/bin/replica-learning.mjs"),
      },
      stdio: ["ignore", "pipe", "pipe"],
    })
    let output = ""
    server.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      output = (output + chunk).slice(-6000)
    })
    server.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      output = (output + chunk).slice(-6000)
    })
    const closed = once(server, "close")
    try {
      await Promise.race([
        closed.then(([code]) => {
          throw new Error(`Local Hub exited before it was ready (${code}).\n${output}`)
        }),
        (async () => {
          const deadline = Date.now() + 15_000
          while (Date.now() < deadline) {
            if (output.includes("Hub API listening")) {
              const response = await fetch(`${url}/api/ready`, {
                signal: AbortSignal.timeout(1000),
              })
              if (response.ok) return
            }
            await delay(100)
          }
          throw new Error(`Local Hub did not become ready.\n${output}`)
        })(),
      ])
      await run({ url, root, artifactDirectory, prototypeRoot })
    } finally {
      if (server.exitCode === null && server.signalCode === null) {
        server.kill("SIGTERM")
        const killTimer = setTimeout(() => server.kill("SIGKILL"), 5000)
        try {
          await closed
        } finally {
          clearTimeout(killTimer)
        }
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
