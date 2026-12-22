import { execFileSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"

import { withCanvasServer } from "../../script/canvas-browser-harness/index.mjs"
import { createArtifactStorage } from "../../server/domains/artifacts/create-artifact-storage"
import { prisma } from "../../server/integrations/prisma"
import { withLocalHub } from "../with-local-hub"
import { branch, checkoutName, localCanvasRepository } from "./constants"

/** Runs packaged canvas and built Hub servers with the same local checkout and successful Build. */
export async function withLocalCanvasHub(
  options: { name: string; prototypeHtml: string; creationOnly?: boolean },
  run: (fixture: {
    url: string
    hubUrl: string
    artifactDirectory: string
    dispatched: readonly { prompt: string }[]
    showCreation: () => Promise<void>
  }) => Promise<void>,
) {
  await withLocalHub(async ({ url: hubUrl, root, artifactDirectory, prototypeRoot }) => {
    const workspace = join(prototypeRoot, checkoutName)
    const sessionDirectory = join(root, "canvas-session")
    await mkdir(workspace)
    await mkdir(sessionDirectory)
    await writeFile(join(workspace, "index.html"), options.prototypeHtml)
    function git(...args: string[]) {
      return execFileSync("git", args, { cwd: workspace, encoding: "utf8" }).trim()
    }
    git("init", "--quiet", "--initial-branch=main")
    git("add", "index.html")
    git(
      "-c",
      "user.name=Local developer",
      "-c",
      "user.email=local@example.test",
      "-c",
      "core.hooksPath=/dev/null",
      "commit",
      "--quiet",
      "--no-gpg-sign",
      "-m",
      "Create release planner",
    )
    git("switch", "--quiet", "--create", branch)
    const commitSha = git("rev-parse", "HEAD")

    const storage = await createArtifactStorage(
      { provider: "filesystem", directory: artifactDirectory },
      { allowUnpinnedDirectory: true },
    )
    const storageKey = "release_planner_index"
    const bytes = Buffer.from(options.prototypeHtml)
    const result = await storage.write(storageKey, bytes)
    if (result.status !== "ok")
      throw new Error(`Could not save the canvas Build: ${result.status}.`)
    const builtAt = new Date("2026-01-01T00:00:00Z")
    await prisma.repository.create({
      data: {
        nameWithOwner: localCanvasRepository,
        defaultBranch: "main",
        localPath: workspace,
        prototypes: {
          create: {
            id: randomUUID(),
            branchName: branch,
            name: options.name,
            registeredAt: builtAt,
            builds: {
              create: {
                id: randomUUID(),
                number: 1,
                state: "successful",
                commitSha,
                startedAt: builtAt,
                finishedAt: builtAt,
                artifacts: {
                  create: {
                    kind: "dist",
                    path: "dist/index.html",
                    storageKey,
                    byteLength: bytes.byteLength,
                  },
                },
              },
            },
          },
        },
      },
    })

    await withCanvasServer(
      {
        ...options,
        checkout: {
          workspace,
          repository: localCanvasRepository,
          hubOrigin: hubUrl,
          sessionDirectory,
        },
      },
      ({ canvas, dispatched, showCreation }) =>
        run({ url: canvas.url, hubUrl, artifactDirectory, dispatched, showCreation }),
    )
  })
}
