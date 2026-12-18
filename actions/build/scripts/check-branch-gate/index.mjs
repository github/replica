import { appendFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

import { readReplicaConfiguration } from "../read-replica-configuration/index.mjs"
import { runActionScript } from "../run-action-script/index.mjs"

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

export async function shouldBuildBranch(root, branch) {
  const config = await readReplicaConfiguration(root)
  if (config === undefined) return true
  if (
    !isObject(config) ||
    config.version !== 1 ||
    (Object.hasOwn(config, "hub") && !isObject(config.hub))
  ) {
    throw new Error(".github/replica.json must be a version 1 object with an optional hub object.")
  }
  const prefixes =
    config.hub && Object.hasOwn(config.hub, "excludedBranches") ? config.hub.excludedBranches : []
  if (
    !Array.isArray(prefixes) ||
    prefixes.length > 50 ||
    prefixes.some(
      (prefix) =>
        typeof prefix !== "string" ||
        prefix.length < 1 ||
        prefix.length > 100 ||
        /[\s\p{Cc}]/u.test(prefix),
    ) ||
    new Set(prefixes).size !== prefixes.length
  ) {
    throw new Error(
      ".github/replica.json hub.excludedBranches must contain up to 50 distinct prefixes of 1–100 characters without spaces or control characters.",
    )
  }
  return !prefixes.some((prefix) => branch.startsWith(prefix))
}

async function main() {
  const {
    GITHUB_REF_TYPE,
    GITHUB_REF_NAME,
    GITHUB_WORKSPACE,
    GITHUB_OUTPUT,
    GITHUB_RUN_ID,
    GITHUB_RUN_ATTEMPT,
    RUNNER_TEMP,
  } = process.env
  if (
    GITHUB_REF_TYPE !== "branch" ||
    !GITHUB_REF_NAME ||
    !GITHUB_WORKSPACE ||
    !GITHUB_OUTPUT ||
    !/^[0-9]+$/.test(GITHUB_RUN_ID ?? "") ||
    !/^[0-9]+$/.test(GITHUB_RUN_ATTEMPT ?? "") ||
    !RUNNER_TEMP
  ) {
    throw new Error("The Replica branch gate requires a GitHub Actions branch run.")
  }
  const build = await shouldBuildBranch(
    join(GITHUB_WORKSPACE, ".replica-default-branch"),
    GITHUB_REF_NAME,
  )
  if (!build) {
    await writeFile(
      join(RUNNER_TEMP, `replica-build-excluded-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}.txt`),
      "Excluded by hub.excludedBranches.\n",
    )
  }
  await appendFile(GITHUB_OUTPUT, `build=${build}\n`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runActionScript(main)
}
