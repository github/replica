import { execFile } from "node:child_process"

export interface GitResult {
  code: number
  stdout: string
  stderr: string
}

export interface GitOptions {
  input?: string
  env?: Record<string, string>
}

// Leaves out the user's and system's Git settings, such as diff prefixes, so diffs don't
// depend on the machine.
export const gitSettings = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }

// Reads and writes latin1 so file bytes survive unchanged, and resolves with Git's exit code.
export function runGit(cwd: string, args: string[], { input, env }: GitOptions = {}) {
  return new Promise<GitResult>((resolve, reject) => {
    const child = execFile(
      "git",
      args,
      {
        cwd,
        encoding: "latin1",
        maxBuffer: 1 << 29,
        env: { ...process.env, ...gitSettings, ...env },
      },
      (error, stdout, stderr) => {
        if (error && typeof error.code !== "number") reject(error)
        else resolve({ code: error ? Number(error.code) : 0, stdout, stderr })
      },
    )
    if (input === undefined) child.stdin?.end()
    else child.stdin?.end(Buffer.from(input, "latin1"))
  })
}

export async function readGit(cwd: string, args: string[], options?: GitOptions) {
  const result = await runGit(cwd, args, options)
  if (result.code !== 0) {
    throw new Error(`git ${args[0]} exited with ${result.code}: ${result.stderr.trim()}`)
  }
  return result.stdout
}

// Every file path in a commit's tree.
export async function treePaths(cwd: string, ref: string) {
  const listing = await readGit(cwd, ["ls-tree", "-r", "-z", "--name-only", ref])
  return new Set(Buffer.from(listing, "latin1").toString("utf8").split("\0").filter(Boolean))
}

// The files `git cat-file --batch` sends, in the order they were asked for, however its output
// is split into chunks.
export async function* readBlobs(output: AsyncIterable<Buffer>) {
  let header = Buffer.alloc(0)
  let body: Buffer[] = []
  // The bytes left of the current file and the line break after it, or -1 between files.
  let left = -1
  for await (const chunk of output) {
    let rest = chunk
    while (rest.length > 0) {
      if (left < 0) {
        const end = rest.indexOf(10)
        if (end === -1) {
          header = Buffer.concat([header, rest])
          break
        }
        const line = Buffer.concat([header, rest.subarray(0, end)]).toString("latin1")
        header = Buffer.alloc(0)
        rest = rest.subarray(end + 1)
        const size = /^[0-9a-f]+ blob (\d+)$/.exec(line)?.[1]
        if (size === undefined) throw new Error(`Git couldn't send a file: ${line}`)
        left = Number(size) + 1
        body = []
      } else {
        const taken = rest.subarray(0, left)
        body.push(taken)
        rest = rest.subarray(taken.length)
        left -= taken.length
        if (left === 0) {
          left = -1
          yield Buffer.concat(body).subarray(0, -1)
        }
      }
    }
  }
  if (left >= 0 || header.length > 0) throw new Error("Git stopped partway through a file.")
}
