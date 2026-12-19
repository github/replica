import { readFile, stat } from "node:fs/promises"
import { join, posix } from "node:path"

// The guides that set Replica's coding, documentation, testing and review rules, relative to the
// repository root. Guides that describe how the product works aren't among them, even when they
// also hold rules, such as hub/docs/database.md: a change updates those along with its code, so
// the reviewer reads the change's version.
const ruleGuides = [
  "CONTRIBUTING.md",
  "docs/coding-conventions.md",
  "docs/documentation-conventions.md",
  "docs/testing-and-review.md",
  "hub/docs/backend-architecture.md",
  "hub/docs/coding-conventions.md",
]

export interface Guide {
  // Relative to the repository root, with forward slashes.
  path: string
  text: string
}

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
    const code = (error as NodeJS.ErrnoException).code
    if (code === "ENOENT" || code === "ENOTDIR") return undefined
    throw error
  }
}

async function checkFolder(directory: string) {
  const found = await stat(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return undefined
    throw error
  })
  if (!found?.isDirectory()) throw new Error(`The guides folder ${directory} isn't a folder.`)
}

// Sorts by code point, so the same paths always list in the same order.
const byCodePoint = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

export interface Guides {
  // The AGENTS.md guides that apply to the changed files, formatted the way the Copilot runtime
  // does, for the system prompt.
  instructions: string
  // Every guide read.
  files: Guide[]
  // Guide paths the trusted copy has no file at, so a review's copy of the change mustn't either.
  absent: string[]
}

// Reads the guides a review follows from a trusted copy of the repository, such as main: the
// AGENTS.md guides that apply to the changed files and the guides that set Replica's rules. A
// change can't rewrite the rules for its own review.
export async function readGuides(directory: string, paths: string[]): Promise<Guides> {
  await checkFolder(directory)
  const folders = guideFolders(paths)
  const texts = new Map<string, string>()
  const absent: string[] = []
  for (const path of [...folders.map((folder) => posix.join(folder, "AGENTS.md")), ...ruleGuides]) {
    const text = await readGuide(join(directory, path))
    if (text === undefined) absent.push(path)
    else texts.set(path, text)
  }
  const blocks = folders.flatMap((folder) => {
    const text = texts.get(posix.join(folder, "AGENTS.md"))
    if (text === undefined) return []
    const lead = folder
      ? `Custom instructions from ${folder}/AGENTS.md. Apply these to files under ${folder}/:\n\n`
      : ""
    return [`<custom_instruction>\n${lead}${text}\n</custom_instruction>`]
  })
  const files: Guide[] = [...texts]
    .map(([path, text]) => ({ path, text }))
    .sort((a, b) => byCodePoint(a.path, b.path))
  return { instructions: blocks.join("\n\n"), files, absent: absent.sort(byCodePoint) }
}

// Reads the AGENTS.md guides that apply to the changed files from a trusted copy of the
// repository, formatted the way the Copilot runtime does.
export async function readInstructions(directory: string, paths: string[]) {
  return (await readGuides(directory, paths)).instructions
}
