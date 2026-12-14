import { writeFileSync } from "node:fs"
import { join } from "node:path"

const directory = process.argv[2]
process.once("SIGBREAK", () => {
  writeFileSync(join(directory, "interrupted"), "SIGBREAK")
  process.exit(0)
})
writeFileSync(join(directory, "ready"), "")
setTimeout(() => process.exit(1), 60_000)
