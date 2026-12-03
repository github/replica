// These usually mean a bug in the action, so their stack trace is worth keeping.
const programmingErrors = [TypeError, ReferenceError, SyntaxError, RangeError]

function escapeData(value) {
  return value.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")
}

/**
 * Runs an action script's command-line entry point. A failed check becomes one GitHub
 * Actions error annotation without an internal stack trace, and the step still fails.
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
    console.log(`::error title=Replica build action::${escapeData(error.message)}`)
    if (process.env.RUNNER_DEBUG === "1") console.error(error)
  }
}
