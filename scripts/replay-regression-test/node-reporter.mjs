import { writeFileSync } from "node:fs"
import { resolve } from "node:path"

export default async function* report(source) {
  const tests = []
  const errors = []
  const names = new Map()
  for await (const { type, data } of source) {
    if (type === "test:start" && data.testId !== undefined) {
      names.set(data.testId, [names.get(data.parentId), data.name].filter(Boolean).join(" "))
    }
    if (type !== "test:pass" && type !== "test:fail") continue
    const error = data.details.error
    const assertion =
      error?.failureType === "testCodeFailure" && error.cause?.code === "ERR_ASSERTION"
    if (data.details.type === "suite" || (data.file && resolve(data.name) === resolve(data.file))) {
      if (error && error.failureType !== "subtestsFailed") errors.push(error.message)
      continue
    }
    tests.push({
      name: names.get(data.testId) ?? data.name,
      file: data.file,
      state: data.skip || data.todo ? "skipped" : type === "test:pass" ? "passed" : "failed",
      assertion,
      detail: error?.cause?.message ?? error?.message,
    })
  }
  writeFileSync(process.env.REPLICA_REPLAY_RESULT, JSON.stringify({ tests, errors }))
}
