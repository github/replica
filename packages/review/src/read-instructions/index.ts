import { readFile, stat } from "node:fs/promises"
import { join, posix } from "node:path"

// The guides Replica's code review skill tells a reviewer to read, relative to the repository root.
const namedGuides = [
  "AGENTS.md",
  "CONTRIBUTING.md",
  "docs/README.md",
  "docs/coding-conventions.md",
  "docs/documentation-conventions.md",
  "docs/testing-and-review.md",
  ".github/extensions/replica-prototype/README.md",
  "hub/docs/prototype-canvas.md",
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

// Inline links and link reference definitions, with or without angle brackets.
const links = /\]\(\s*(?:<([^>]+)>|([^)\s]+))|^\s{0,3}\[[^\]]+\]:\s*(?:<([^>]+)>|(\S+))/gm

// The Markdown files in the repository that a guide links to, relative to the repository root.
function linkedGuides(path: string, text: string) {
  const found: string[] = []
  for (const match of text.matchAll(links)) {
    const target = match[1] ?? match[2] ?? match[3] ?? match[4] ?? ""
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("#")) continue
    let file = target.replace(/[#?][\s\S]*$/, "")
    try {
      file = decodeURIComponent(file)
    } catch {
      continue
    }
    if (!file.endsWith(".md") || file.includes("\0")) continue
    const linked = file.startsWith("/")
      ? posix.normalize(file.slice(1))
      : posix.join(posix.dirname(path), file)
    if (linked === ".." || linked.startsWith("../") || posix.isAbsolute(linked)) continue
    found.push(linked)
  }
  return found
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
// AGENTS.md guides that apply to the changed files, the guides Replica's code review skill names,
// and every Markdown file they link to, however deep. A change can't rewrite the guidance for its
// own review.
export async function readGuides(directory: string, paths: string[]): Promise<Guides> {
  await checkFolder(directory)
  const folders = guideFolders(paths)
  const queue = [...folders.map((folder) => posix.join(folder, "AGENTS.md")), ...namedGuides]
  const seen = new Set<string>()
  const texts = new Map<string, string>()
  const absent: string[] = []
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    if (seen.has(next)) continue
    seen.add(next)
    const text = await readGuide(join(directory, next))
    if (text === undefined) {
      absent.push(next)
      continue
    }
    texts.set(next, text)
    queue.push(...linkedGuides(next, text))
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
