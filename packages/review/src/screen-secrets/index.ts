import { readdir, readFile, writeFile } from "node:fs/promises"
import { join, relative, resolve } from "node:path"
import { pathToFileURL } from "node:url"

// A private key's text up to its end line, including an encrypted key's Proc-Type and DEK-Info
// lines. In JSON, its line breaks are escaped once or, inside an escaped string, more than once.
// In a diff, each line starts with -, + or a space.
const keyText = String.raw`(?:[A-Za-z0-9+/=:, \t\r-]|\n|\\+[nr])`
const keyEnd = "-----END[A-Z0-9 ]*PRIVATE KEY-----"

// Keeps a match from starting at the last digit of a JSON character code, such as the A of
// \u000A before KIA… or the e of \u001e before yJ….
const notInCharacterCode = String.raw`(?<!(?:^|[^\\])(?:\\\\)*\\u[0-9A-Fa-f]{3})`

// One part of a JSON web token. Without a limit, screening text full of eyJ takes time that
// grows with the square of its length. Real tokens fit well within it: an Entra ID token listing
// 200 groups has a payload of about 12,000 characters.
const jwtPart = "[A-Za-z0-9_-]{8,16384}"

// Shapes of credentials a reviewer could copy from the code it reads or the runtime it runs in.
// None of them match a JSON quote or only part of a backslash escape, so a screened JSON file
// stays valid. They don't need a word boundary, since a name such as GITHUB_TOKEN_ghs_… would
// otherwise hide one.
const secretPatterns = [
  /gh[pousr]_[A-Za-z0-9]{36,255}/g,
  /github_pat_[A-Za-z0-9_]{22,255}/g,
  // Skips an n that ends a JSON escape, such as a line break followed by pm_….
  /(?<=(?:^|[^\\])(?:\\\\)*)npm_[A-Za-z0-9]{36}/g,
  new RegExp(String.raw`${notInCharacterCode}(?:AKIA|ASIA)[A-Z0-9]{16}`, "g"),
  /xox[abeoprs]-[A-Za-z0-9-]{10,}/g,
  new RegExp(String.raw`${notInCharacterCode}eyJ${jwtPart}\.eyJ${jwtPart}\.${jwtPart}`, "g"),
  // Stops at the key's end line when there is one, and otherwise removes everything that could be key text.
  new RegExp(
    String.raw`-----BEGIN[A-Z0-9 ]*PRIVATE KEY-----(?:${keyText}*?${keyEnd}|${keyText}*)`,
    "g",
  ),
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

// Makes text from a change or a reviewer safe for one line of a GitHub Actions log, which nothing
// screens later. Escaping line breaks keeps the text from starting a workflow command, and
// escaping the bracket in "##[" breaks the runner's older command marker, which works anywhere
// in a line.
export function screenLogLine(text: string) {
  return redactSecrets(text)
    .text.replace(
      /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g,
      (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
    )
    .replace(/(?<=##)\[/g, "\\u005b")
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
