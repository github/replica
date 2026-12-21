import { writeFileSync } from "node:fs"

export default class RegressionReporter {
  activeHooks = new Map()

  onHookStart({ entity, name }) {
    const hooks = this.activeHooks.get(entity.id) ?? new Set()
    hooks.add(name)
    this.activeHooks.set(entity.id, hooks)
  }

  onHookEnd({ entity, name }) {
    const hooks = this.activeHooks.get(entity.id)
    if (!hooks) return
    hooks.delete(name)
    if (!hooks.size) this.activeHooks.delete(entity.id)
  }

  onTestRunEnd(modules, unhandledErrors, reason) {
    const errors = unhandledErrors.map((error) => error.message)
    if (reason === "interrupted") errors.push("Vitest run interrupted")
    for (const hooks of this.activeHooks.values()) {
      for (const hook of hooks) errors.push(`The ${hook} hook did not complete`)
    }
    const tests = []
    for (const module of modules) {
      errors.push(...module.errors().map((error) => error.message))
      for (const suite of module.children.allSuites()) {
        errors.push(...suite.errors().map((error) => error.message))
      }
      for (const test of module.children.allTests()) {
        const { state, errors: failures = [] } = test.result()
        const diagnostic = test.diagnostic()
        if (diagnostic?.retryCount || diagnostic?.repeatCount) {
          errors.push(`The case ${test.fullName} used runner retries or repeats`)
        }
        const [failure] = failures
        tests.push({
          name: test.fullName,
          file: module.moduleId,
          state,
          assertion:
            failures.length === 1 &&
            !this.activeHooks.has(test.id) &&
            (failure.name === "AssertionError" || failure.nameStr === "AssertionError") &&
            typeof failure.stack === "string" &&
            !failure.stack.includes("callSuiteHook"),
          detail: failures.map((error) => error.message).join("\n"),
        })
      }
    }
    writeFileSync(process.env.REPLICA_REPLAY_RESULT, JSON.stringify({ tests, errors }))
  }
}
