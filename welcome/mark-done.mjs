import path from "node:path"
import { fileURLToPath } from "node:url"

import { progressFile, setStepDone } from "./lib/progress.mjs"
import { createActions } from "./lib/prompts.mjs"

// Agents run this when a Welcome prompt's work is finished, so the page can mark the step done.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const [id, flag] = process.argv.slice(2)
const ids = createActions({ repoRoot, baseBranch: null }).map((action) => action.id)

if (!ids.includes(id) || (flag && flag !== "--undo")) {
  console.error(`Usage: node mark-done.mjs <${ids.join("|")}> [--undo]`)
  process.exit(1)
}

await setStepDone(progressFile(repoRoot), id, flag !== "--undo")
console.log(`Marked "${id}" as ${flag ? "not done" : "done"} on the Replica Welcome page.`)
