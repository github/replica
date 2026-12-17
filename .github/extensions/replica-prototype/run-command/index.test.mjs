import assert from "node:assert/strict"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { describe, it } from "node:test"

import { runCommand } from "./index.mjs"

describe("runCommand()", () => {
  it("preserves literal arguments, the working directory and the supplied environment", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "replica-run-command-"))
    try {
      const cwd = await realpath(directory)
      const argument = "$(printf not-a-shell)"
      const result = await runCommand(
        process.execPath,
        [
          "-e",
          "process.stdout.write(JSON.stringify([process.cwd(), process.argv[1], process.env.REPLICA_COMMAND_TEST]))",
          argument,
        ],
        cwd,
        { env: { REPLICA_COMMAND_TEST: "present" } },
      )
      assert.equal(result.ok, true)
      assert.deepEqual(JSON.parse(result.stdout), [cwd, argument, "present"])
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it("reports a missing executable without inventing process output", async () => {
    const command = "/replica-command-test/missing-executable"
    assert.deepEqual(await runCommand(command, [], process.cwd()), {
      ok: false,
      error: `${command} is not installed.`,
    })
  })

  it("retains the exit code and both output streams from a failed command", async () => {
    assert.deepEqual(
      await runCommand(process.execPath, [
        "-e",
        'process.stdout.write("partial result"); process.stderr.write("  command failed\\n"); process.exitCode = 7',
      ]),
      {
        ok: false,
        error: "command failed",
        exitCode: 7,
        stdout: "partial result",
        stderr: "  command failed\n",
      },
    )
    const withoutStderr = await runCommand(process.execPath, ["-e", "process.exitCode = 8"])
    assert.equal(withoutStderr.ok, false)
    assert.equal(withoutStderr.exitCode, 8)
    assert.match(withoutStderr.error, /Command failed/)

    const signaled = await runCommand(process.execPath, [
      "-e",
      'process.kill(process.pid, "SIGTERM")',
    ])
    assert.equal(signaled.ok, false)
    assert.equal(signaled.exitCode, process.platform === "win32" ? 1 : null)
  })

  it("retains the output-buffer failure even when stderr contains only warnings", async () => {
    const result = await runCommand(process.execPath, [
      "-e",
      'process.stderr.write("warning: CRLF will be replaced by LF\\n".repeat(40_000))',
    ])

    assert.equal(result.ok, false)
    assert.equal(result.exitCode, "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
    assert.match(result.error, /warning: CRLF/)
    assert.match(result.termination, /stderr maxBuffer length exceeded/i)
    assert.ok(result.stderr.length > 0)
  })

  it("identifies a timeout at the configured deadline even when stderr contains a warning and the child handles the signal", async () => {
    const result = await runCommand(
      process.execPath,
      [
        "-e",
        'process.on("SIGTERM", () => process.exit(143)); process.stderr.write("warning: CRLF will be replaced by LF\\n"); setInterval(() => {}, 1000)',
      ],
      undefined,
      { timeout: 2_000 },
    )

    assert.equal(result.ok, false)
    assert.equal(result.exitCode, process.platform === "win32" ? null : 143)
    assert.match(result.error, /warning: CRLF/)
    assert.equal(result.termination, "timed out after 2000 ms")
  })
})
