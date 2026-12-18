import { execFileSync } from "node:child_process"
import { readFileSync, realpathSync } from "node:fs"
import os from "node:os"
import path from "node:path"

const NPX_SPEC = /^github:github\/replica(?:#(.+))?$/

function git(repoRoot, args) {
  try {
    return execFileSync("git", ["-C", repoRoot, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim()
  } catch {
    return null
  }
}

// npx installs the package in <cache>/node_modules/@replica/commands and records the requested
// spec, including its branch or commit, in <cache>/package.json.
function readNpxRef(repoRoot) {
  try {
    const manifest = JSON.parse(
      readFileSync(path.join(repoRoot, "..", "..", "..", "package.json"), "utf8"),
    )
    for (const spec of manifest._npx?.packages ?? []) {
      const match = NPX_SPEC.exec(spec)
      if (match) return match[1] ?? null
    }
  } catch {
    // Not an npx copy, or its manifest is unreadable; clone the default branch.
  }
  return null
}

/**
 * Where Welcome is running from. In a Git checkout, `baseBranch` is the branch checked out now,
 * or null when detached. Otherwise npx downloaded it, and `download` says what to clone.
 */
export function readSource(repoRoot, { home = os.homedir() } = {}) {
  const topLevel = git(repoRoot, ["rev-parse", "--show-toplevel"])
  if (topLevel && realpathSync(topLevel) === realpathSync(repoRoot)) {
    return {
      baseBranch: git(repoRoot, ["symbolic-ref", "--quiet", "--short", "HEAD"]),
      download: null,
    }
  }
  return {
    baseBranch: null,
    download: { ref: readNpxRef(repoRoot), cloneTo: path.join(home, "replica") },
  }
}
