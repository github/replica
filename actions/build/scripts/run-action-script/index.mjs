// These usually mean a bug in the action, so their stack trace is worth keeping.
const programmingErrors = [TypeError, ReferenceError, SyntaxError, RangeError]

function escapeData(value) {
  return value.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")
}

/** Reports a problem that does not fail the step, as a warning annotation under GitHub Actions. */
export function reportWarning(message) {
  if (process.env.GITHUB_ACTIONS === "true") {
    console.log(`::warning title=Replica build action::${escapeData(message)}`)
  } else {
    console.warn(message)
  }
}

/**
 * Runs an action script's command-line entry point. A failed check prints its message without
 * an internal stack trace, and the step still fails. Under GitHub Actions the message becomes
 * one error annotation; elsewhere, such as Hub's Local Builds, it stays plain text.
 * Set RUNNER_DEBUG (re-run with debug logging) to also print the stack trace.
 */
export async function runActionScript(main) {
  try {
    await main()
  } catch (error) {
    process.exitCode = 1
    if (!(error instanceof Error) || programmingErrors.some((type) => error instanceof type)) {
      console.error(error)
      return
    }
    if (process.env.GITHUB_ACTIONS === "true") {
      console.log(`::error title=Replica build action::${escapeData(error.message)}`)
    } else {
      console.error(error.message)
    }
    if (process.env.RUNNER_DEBUG === "1") console.error(error)
  }
}
