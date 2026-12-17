import { spawn } from "node:child_process"
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises"
import path from "node:path"
import { performance } from "node:perf_hooks"

import { nodeImage } from "./constants.ts"
import type { LocalReplicaBuildInput, LocalReplicaBuildResult } from "./types.ts"

async function run(
  command: string,
  arguments_: string[],
  label: string,
  options: { timeoutMs?: number; reportedTimeoutMs?: number; onTimeout?: () => Promise<void> } = {},
) {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, arguments_, {
      stdio: ["ignore", "pipe", "pipe"],
      // Action scripts print plain-text failures, not workflow commands, outside GitHub Actions.
      env: { ...process.env, GITHUB_ACTIONS: undefined },
      detached: process.platform !== "win32",
    })
    let output = ""
    function collect(chunk: Buffer) {
      output = `${output}${chunk.toString("utf8")}`.slice(-16_384)
    }
    child.stdout.on("data", collect)
    child.stderr.on("data", collect)
    let timer: ReturnType<typeof setTimeout> | undefined
    let timedOut = false
    let timeoutCleanup: Promise<void> | undefined
    if (options.timeoutMs) {
      timer = setTimeout(() => {
        timedOut = true
        try {
          if (process.platform === "win32") child.kill("SIGKILL")
          else process.kill(-child.pid!, "SIGKILL")
        } catch {
          // The process may finish while its timeout callback is being delivered.
        }
        timeoutCleanup = options.onTimeout?.()
      }, options.timeoutMs)
    }
    child.once("error", reject)
    child.once("close", (code) => {
      void finish(code)
    })
    async function finish(code: number | null) {
      clearTimeout(timer)
      await timeoutCleanup
      if (code === 0 && !timedOut) resolve()
      else {
        const detail = output.trim().split("\n").slice(-8).join("\n").slice(-800)
        reject(
          new Error(
            timedOut
              ? `${label} exceeded ${Math.ceil((options.reportedTimeoutMs ?? options.timeoutMs ?? 0) / 60_000)} minutes.`
              : `${label} failed${detail ? `: ${detail}` : "."}`,
          ),
        )
      }
    }
  })
}

export async function runLocalReplicaBuild({
  repositoryPath,
  commitSha,
  actionRoot,
  temporaryRoot,
  executionTimeoutMs,
  onCleanupError,
}: LocalReplicaBuildInput): Promise<LocalReplicaBuildResult> {
  await mkdir(temporaryRoot, { recursive: true })
  const directory = await mkdtemp(path.join(temporaryRoot, "replica-local-build-"))
  const checkout = path.join(directory, "checkout")
  const buildRoot = path.join(directory, "build-root")
  const screenshots = path.join(directory, "screenshots")
  const packageDirectory = path.join(directory, "replica-build-v1")
  const containerTemporary = path.join(directory, "container-tmp")
  let worktreeAdded = false

  async function cleanup() {
    try {
      if (worktreeAdded) {
        await run(
          "git",
          ["-C", repositoryPath, "worktree", "remove", "--force", checkout],
          "Build checkout cleanup",
        )
        worktreeAdded = false
      }
    } finally {
      await rm(directory, { force: true, recursive: true })
    }
  }

  try {
    await run(
      "git",
      ["-C", repositoryPath, "worktree", "add", "--detach", checkout, commitSha],
      "Committed checkout",
    )
    worktreeAdded = true
    await run(
      process.execPath,
      [path.join(actionRoot, "scripts/validate-repository/index.mjs"), "--root", checkout],
      "Repository validation",
    )
    const user = `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`
    const containerName = `replica-local-build-${path.basename(directory)}`
    const npmEnvironment = [
      "npm_config_registry",
      "npm_config_replace_registry_host",
      "npm_config_maxsockets",
      "npm_config_fetch_retries",
      "npm_config_fetch_retry_mintimeout",
      "npm_config_fetch_retry_maxtimeout",
    ].flatMap((name) => (process.env[name] ? ["--env", `${name}=${process.env[name]}`] : []))
    await mkdir(containerTemporary)
    const deadline = performance.now() + executionTimeoutMs
    for (const stage of [
      { command: "npm ci", label: "Prototype dependency installation", network: [] },
      { command: "npm run build", label: "Prototype build", network: ["--network", "none"] },
    ]) {
      const remaining = deadline - performance.now()
      if (remaining <= 0) {
        throw new Error(
          `${stage.label} exceeded ${Math.ceil(executionTimeoutMs / 60_000)} minutes.`,
        )
      }
      await run(
        "docker",
        [
          "run",
          "--rm",
          "--cap-drop=ALL",
          "--security-opt=no-new-privileges",
          "--pids-limit=512",
          "--memory=2g",
          "--cpus=2",
          "--name",
          containerName,
          "--user",
          user,
          "--env",
          "HOME=/tmp",
          ...stage.network,
          ...npmEnvironment,
          "--mount",
          `type=bind,source=${checkout},target=/workspace`,
          "--mount",
          `type=bind,source=${containerTemporary},target=/tmp`,
          "--workdir",
          "/workspace",
          nodeImage,
          "sh",
          "-lc",
          stage.command,
        ],
        stage.label,
        {
          timeoutMs: remaining,
          reportedTimeoutMs: executionTimeoutMs,
          onTimeout: async () => {
            await run(
              "docker",
              ["rm", "--force", containerName],
              "Prototype container cleanup",
            ).catch(() => undefined)
          },
        },
      )
    }
    await mkdir(buildRoot, { recursive: true })
    await cp(path.join(checkout, "dist"), path.join(buildRoot, "dist"), {
      recursive: true,
      verbatimSymlinks: true,
    })
    await run(
      process.execPath,
      [path.join(actionRoot, "scripts/validate-build-output/index.mjs"), "--root", buildRoot],
      "Build output validation",
    )
    await run(
      process.execPath,
      [
        path.join(actionRoot, "scripts/capture-screenshots/index.mjs"),
        "--root",
        buildRoot,
        "--config-root",
        checkout,
        "--screenshots",
        screenshots,
      ],
      "Screenshot capture",
      { timeoutMs: 5 * 60_000 },
    )
    await run(
      process.execPath,
      [
        path.join(actionRoot, "scripts/create-package/index.mjs"),
        "--root",
        buildRoot,
        "--screenshots",
        screenshots,
        "--output",
        packageDirectory,
      ],
      "Replica package creation",
    )

    return { packageDirectory, cleanup }
  } catch (error) {
    await cleanup().catch(onCleanupError)
    throw error
  }
}
