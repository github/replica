import { readFile } from "node:fs/promises"
import { join, posix } from "node:path"

// The folders whose guides apply to a file: the root, then each folder down to the file's own.
function guideFolders(paths: string[]) {
  const folders = new Set([""])
  for (const path of paths) {
    const parts = posix.dirname(path).split("/")
    // Git doesn't store such paths, but a guide must never come from outside the copy.
    if (parts.includes("..") || path.startsWith("/")) continue
    for (let depth = 1; depth <= parts.length; depth++) {
      const folder = parts.slice(0, depth).join("/")
      if (folder !== ".") folders.add(folder)
    }
  }
  return [...folders].sort(
    (a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b),
  )
}

async function readGuide(file: string) {
  try {
    return await readFile(file, "utf8")
  } catch (error) {
    // A folder in the change can be a file in the trusted copy, which then has no guide for it.
    const missing = ["ENOENT", "ENOTDIR"]
    if (missing.includes((error as NodeJS.ErrnoException).code ?? "")) return undefined
    throw error
  }
}

// Reads the AGENTS.md guides that apply to the changed files from a trusted copy
// of the repository, such as the base branch, and formats them the way the
// Copilot runtime does. A change can't rewrite the guidance for its own review.
export async function readInstructions(directory: string, paths: string[]) {
  const blocks: string[] = []
  for (const folder of guideFolders(paths)) {
    const text = await readGuide(join(directory, folder, "AGENTS.md"))
    if (text === undefined) continue
    const lead = folder
      ? `Custom instructions from ${folder}/AGENTS.md. Apply these to files under ${folder}/:\n\n`
      : ""
    blocks.push(`<custom_instruction>\n${lead}${text}\n</custom_instruction>`)
  }
  return blocks.join("\n\n")
}
