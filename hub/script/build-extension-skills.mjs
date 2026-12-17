import { cp, mkdir, rm } from "node:fs/promises"

const source = new URL("../../starters/shared/.agents/skills/review-hub-feedback/", import.meta.url)
const destination = new URL(
  "../../.github/extensions/replica-prototype/skills/review-hub-feedback/",
  import.meta.url,
)
await rm(destination, { recursive: true, force: true })
await mkdir(destination, { recursive: true })
await cp(source, destination, { recursive: true })
