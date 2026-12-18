import { readdir, readFile, writeFile } from "node:fs/promises"
import { join, relative, resolve } from "node:path"
import { pathToFileURL } from "node:url"

// Shapes of credentials a reviewer could copy from the code it reads or the runtime it runs in.
// None of them match JSON quotes or backslash escapes, so a screened JSON file stays valid.
// They don't need a word boundary, since a name such as GITHUB_TOKEN_ghs_… would otherwise hide one.
const secretPatterns = [
  /gh[pousr]_[A-Za-z0-9]{36,255}/g,
  /github_pat_[A-Za-z0-9_]{22,255}/g,
  /(?:AKIA|ASIA)[A-Z0-9]{16}/g,
  /xox[abeoprs]-[A-Za-z0-9-]{10,}/g,
  /eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  // In JSON, a key's line breaks are escaped once or, inside an escaped string, more than once.
  /-----BEGIN[A-Z0-9 ]*PRIVATE KEY-----(?:[A-Za-z0-9+/=\s]|\\+[nr])*(?:-----END[A-Z0-9 ]*PRIVATE KEY-----)?/g,
]

export const redaction = "[redacted]"

// Replaces anything that looks like a credential, and counts the replacements.
export function redactSecrets(text: string) {
  let found = 0
  let screened = text
  for (const pattern of secretPatterns) {
    screened = screened.replace(pattern, () => {
      found++
      return redaction
    })
  }
  return { text: screened, found }
}

// Screens every file under a folder in place, and returns the files that had something removed.
export async function redactFolder(folder: string) {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true })
  const changed: { path: string; found: number }[] = []
  for (const entry of entries.filter((entry) => entry.isFile())) {
    const file = join(entry.parentPath, entry.name)
    const { text, found } = redactSecrets(await readFile(file, "utf8"))
    if (found === 0) continue
    await writeFile(file, text)
    changed.push({ path: relative(folder, file), found })
  }
  return changed
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const folder = process.argv[2]
  if (!folder) {
    console.error("Usage: node packages/review/src/screen-secrets/index.ts <folder>")
    process.exit(2)
  }
  for (const { path, found } of await redactFolder(folder)) {
    console.log(`::warning::Removed ${found} possible credentials from ${path}.`)
  }
}
