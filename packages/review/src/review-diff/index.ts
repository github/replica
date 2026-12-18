export interface LineRange {
  start: number
  end: number
}

export interface ShownFile {
  // Relative to the repository root.
  path: string
  // Lines the diff changes, numbered as in the reviewed commit.
  changed: LineRange[]
  // Lines the diff shows, changed or not, numbered as in the reviewed commit.
  hunks: LineRange[]
}

export interface ReviewDiff {
  diff: string
  files: ShownFile[]
  // Generated and binary files left out of the diff.
  skipped: string[]
}

export interface ReviewDiffOptions {
  // Whether a path exists in the reviewed commit, so compiled extension modules count as generated.
  hasFile: (path: string) => boolean
}

// Files Hub's generators rebuild from other files, so their diffs repeat the source change.
// The extension's other skills are written by hand.
const generated = [
  /^\.github\/extensions\/replica-prototype\/assets\//,
  /^\.github\/extensions\/replica-prototype\/skills\/review-hub-feedback\//,
  /^hub\/client\/utils\/prototype-controls\/browser\.js$/,
  /^hub\/client\/utils\/prototype-controls\/controls-shape\.cjs$/,
  /^hub\/client\/features\/install-replica-controls-bridge\/bridge\.js$/,
  /^hub\/\.storybook\/preview-fixtures\/build-controls\/controls\.js$/,
  /^hub\/server\/assets\/hosted-(preview|review)-bridge\.ts$/,
]

// Compiled extension modules sit next to their .mts source.
const isGenerated = (path: string, hasFile: (path: string) => boolean) =>
  generated.some((pattern) => pattern.test(path)) ||
  (path.startsWith(".github/extensions/replica-prototype/") &&
    path.endsWith(".mjs") &&
    hasFile(path.replace(/\.mjs$/, ".mts")))

const fileSections = (diff: string) =>
  diff.split(/^(?=diff --git )/m).filter((section) => section.startsWith("diff --git "))

const escapes: Record<string, string> = {
  a: "\x07",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
}

// Git quotes a name with unusual characters and writes them as C escapes, with other bytes in
// octal. In ---/+++ lines it also ends a name that contains a space with a tab.
function unquote(label: string) {
  const name = label.endsWith("\t") ? label.slice(0, -1) : label
  if (!name.startsWith('"')) return name
  return name
    .slice(1, -1)
    .replace(/\\([0-7]{3}|.)/g, (_, escape: string) =>
      escape.length === 3 ? String.fromCharCode(parseInt(escape, 8)) : (escapes[escape] ?? escape),
    )
}

function sectionPath(section: string) {
  const firstHunk = section.search(/^@@ /m)
  const header = (firstHunk === -1 ? section : section.slice(0, firstHunk)).split("\n")
  const labelled = (marker: string, prefix: string) => {
    const line = header.find((line) => line.startsWith(marker))
    const name = line === undefined ? undefined : unquote(line.slice(marker.length))
    return name?.startsWith(prefix) ? name.slice(prefix.length) : undefined
  }
  // Without renames both names in the first line match, so the first half names the file.
  const names = header[0].slice("diff --git ".length)
  return (
    labelled("+++ ", "b/") ??
    labelled("--- ", "a/") ??
    unquote(names.slice(0, (names.length - 1) / 2)).slice("a/".length)
  )
}

const wholeFile: LineRange = { start: 1, end: Number.MAX_SAFE_INTEGER }
const binary = /^(GIT binary patch|Binary files)/m
const utf8 = (latin1: string) => Buffer.from(latin1, "latin1").toString("utf8")

// Finds the lines a diff changes on its new side. A block that only removes
// lines marks the lines on either side of the gap. A deleted file, or one with
// only a mode change, counts as changed throughout.
function changedLines(section: string): LineRange[] {
  const firstHunk = section.search(/^@@ /m)
  if (firstHunk === -1 || /^\+\+\+ \/dev\/null$/m.test(section)) return [wholeFile]
  const ranges: LineRange[] = []
  let line = 0
  let block: { first?: number; last?: number } | undefined
  const close = () => {
    if (block) {
      ranges.push(
        block.first === undefined || block.last === undefined
          ? { start: Math.max(1, line - 1), end: line }
          : { start: block.first, end: block.last },
      )
    }
    block = undefined
  }
  for (const text of section.slice(firstHunk).split("\n")) {
    const hunk = text.match(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/)
    if (hunk) {
      close()
      // An empty new side names the line before the gap.
      line = Number(hunk[1]) + (hunk[2] === "0" ? 1 : 0)
    } else if (text.startsWith("+")) {
      block ??= {}
      block.first ??= line
      block.last = line++
    } else if (text.startsWith("-")) {
      block ??= {}
    } else if (!text.startsWith("\\")) {
      close()
      line++
    }
  }
  close()
  return ranges
}

// Finds the lines a diff shows on its new side, changed or not. A block that only removes lines
// shows the lines on either side of the gap. A deleted file, or one with only a mode change,
// counts as shown throughout.
function shownLines(section: string): LineRange[] {
  if (!/^@@ /m.test(section) || /^\+\+\+ \/dev\/null$/m.test(section)) return [wholeFile]
  return [...section.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)].map(([, first, size]) => {
    const start = Number(first)
    const lines = size === undefined ? 1 : Number(size)
    return lines === 0
      ? { start: Math.max(1, start), end: start + 1 }
      : { start, end: start + lines - 1 }
  })
}

// Builds the diff a reviewer reads from a diff read as latin1. Binary and generated
// files are left out, and index lines are dropped because they name blobs the
// reviewer can't read.
export function reviewDiff(patch: string, { hasFile }: ReviewDiffOptions): ReviewDiff {
  const shown: string[] = []
  const files: ShownFile[] = []
  const skipped: string[] = []
  for (const section of fileSections(patch)) {
    const path = utf8(sectionPath(section))
    if (binary.test(section) || isGenerated(path, hasFile)) {
      skipped.push(path)
      continue
    }
    const text = section
      .split("\n")
      .filter((line) => !line.startsWith("index "))
      .join("\n")
    shown.push(text)
    files.push({ path, changed: changedLines(text), hunks: shownLines(text) })
  }
  return { diff: utf8(shown.join("")), files, skipped }
}
