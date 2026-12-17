import { mkdtemp, rm, stat } from "node:fs/promises"
import path from "node:path"

import { runCommand, type CommandResult } from "../run-command/index.mjs"
import { gitShaPattern } from "../identity-patterns/index.mjs"
import type { CanvasContext } from "../create-canvas-context/index.mjs"

export type ReviewRevision = Awaited<ReturnType<typeof captureReviewRevision>>

const outputLimit = 2000

function truncate(text: string) {
  return text.length > outputLimit
    ? `${text.slice(0, outputLimit / 2)}\n[Git output omitted.]\n${text.slice(-outputLimit / 2)}`
    : text
}

// Keep Git's errors visible when repeated warnings, such as line-ending notices, surround them.
function boundGitOutput(detail: string) {
  if (detail.length <= outputLimit) return detail
  const lines = detail.split(/\r?\n/)
  const warnings = lines.filter((line) => /^warning:/i.test(line)).length
  const kept = lines.filter((line) => !/^warning:/i.test(line) && line.trim())
  if (!kept.length) return truncate(detail)
  const output = truncate(kept.join("\n"))
  return warnings ? `${output}\n[${warnings} Git warning lines omitted.]` : output
}

function captureFailure(stage: string, result: Extract<CommandResult, { ok: false }>) {
  const reason =
    result.termination ??
    (typeof result.exitCode === "number"
      ? `exit code ${result.exitCode}`
      : (result.exitCode ?? "exit status unavailable"))
  return new Error(
    `Could not capture the local review revision (git ${stage}; ${reason}): ${boundGitOutput(result.error.trim())}`,
  )
}

async function isDirectory(directory: string) {
  try {
    return (await stat(directory)).isDirectory()
  } catch {
    return false
  }
}

// A missing working directory and a missing executable both surface as ENOENT.
async function commandFailure(
  repositoryPath: string,
  stage: string,
  result: Extract<CommandResult, { ok: false }>,
) {
  if (result.exitCode === undefined && !(await isDirectory(repositoryPath)))
    return new Error(
      `Could not capture the local review revision: the prototype checkout is unavailable at ${repositoryPath}.`,
    )
  return captureFailure(stage, result)
}

export async function captureReviewRevision(context: Pick<CanvasContext, "repositoryPath">) {
  const gitDirectory = await runCommand(
    "git",
    ["rev-parse", "--absolute-git-dir"],
    context.repositoryPath,
  )
  if (!gitDirectory.ok)
    throw await commandFailure(context.repositoryPath, "rev-parse --absolute-git-dir", gitDirectory)
  const directory = await mkdtemp(path.join(gitDirectory.stdout.trim(), "replica-review-"))
  const env = { ...process.env, GIT_INDEX_FILE: path.join(directory, "index") }
  const config = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null"]
  async function git(args: string[], optional = false) {
    const result = await runCommand("git", [...config, ...args], context.repositoryPath, { env })
    if (!result.ok && !(optional && result.exitCode === 1 && !result.termination))
      throw await commandFailure(
        context.repositoryPath,
        args.filter((arg) => arg !== "--literal-pathspecs")[0] ?? "",
        result,
      )
    if (typeof result.stdout !== "string")
      throw new Error("Git did not return output while capturing the local review revision.")
    return { ...result, stdout: result.stdout }
  }
  try {
    // Snapshotting must not execute repository-defined clean filters or filter processes.
    const filters = await git(
      ["config", "--name-only", "--get-regexp", "^filter\\..*\\.(clean|process|required)$"],
      true,
    )
    for (const key of filters.stdout.trim().split("\n").filter(Boolean)) {
      config.push("-c", `${key}=${key.endsWith(".required") ? "false" : ""}`)
    }
    // Advisory line-ending warnings repeat for every converted file; other values, including a
    // bare key that means true, keep their behavior. The setting never changes the tree.
    // Git reports a missing key with exit code 1; other lookup failures stop the capture.
    const safecrlf = await git(["config", "--get", "core.safecrlf"], true)
    const missing = !safecrlf.ok && safecrlf.exitCode === 1
    if (missing || (safecrlf.ok && safecrlf.stdout.trim().toLowerCase() === "warn"))
      config.push("-c", "core.safecrlf=false")
    const head = (await git(["rev-parse", "HEAD"])).stdout.trim()
    const branch = (await git(["branch", "--show-current"])).stdout.trim()
    const headTree = (await git(["rev-parse", "HEAD^{tree}"])).stdout.trim()
    if (!gitShaPattern.test(head) || !branch)
      throw new Error("Open a committed, named branch before commenting.")
    await git(["read-tree", head])
    const files = (
      await git(["ls-files", "-z", "--cached", "--others", "--exclude-standard"])
    ).stdout
      .split("\0")
      .filter(Boolean)
    for (let offset = 0; offset < files.length; offset += 100) {
      const attributes = (
        await git([
          "--literal-pathspecs",
          "check-attr",
          "-z",
          "filter",
          "--",
          ...files.slice(offset, offset + 100),
        ])
      ).stdout.split("\0")
      for (let index = 2; index < attributes.length; index += 3) {
        if (!["unspecified", "unset"].includes(attributes[index] ?? ""))
          throw new Error("Local review revisions do not support Git clean filters.")
      }
    }
    const submodules = (await git(["ls-files", "--stage", "-z"])).stdout
      .split("\0")
      .filter((entry) => entry.startsWith("160000 "))
      .map((entry) => entry.slice(entry.indexOf("\t") + 1))
    for (let offset = 0; offset < submodules.length; offset += 100) {
      const changed = await git([
        "--literal-pathspecs",
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--ignore-submodules=none",
        "--name-only",
        "-z",
        "--diff-filter=M",
        head,
        "--",
        ...submodules.slice(offset, offset + 100),
      ])
      if (changed.stdout)
        throw new Error("Commit or discard submodule changes before commenting on this preview.")
    }
    await git(["add", "--all", "--", "."])
    const treeSha = (await git(["write-tree"])).stdout.trim()
    const currentHead = (await git(["rev-parse", "HEAD"])).stdout.trim()
    const currentBranch = (await git(["branch", "--show-current"])).stdout.trim()
    const remaining = await git(
      ["diff", "--no-ext-diff", "--no-textconv", "--quiet", "--ignore-submodules=none"],
      true,
    )
    const untracked = (await git(["ls-files", "--others", "--exclude-standard"])).stdout
    if (currentHead !== head || currentBranch !== branch || !remaining.ok || untracked)
      throw new Error("The checkout changed while capturing this review revision. Try again.")
    if (!gitShaPattern.test(treeSha))
      throw new Error("Could not verify the local review source tree.")
    return { treeSha, commitSha: head, clean: treeSha === headTree }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
