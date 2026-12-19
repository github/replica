import { readFileSync, statSync } from "node:fs"
import { basename, delimiter, dirname, extname, isAbsolute, join, parse } from "node:path"

export class CommandLaunchError extends Error {}

function windowsEnvironment(overrides?: NodeJS.ProcessEnv) {
  const entries = new Map<string, [string, string | undefined]>()
  for (const [name, value] of [...Object.entries(process.env), ...Object.entries(overrides ?? {})])
    entries.set(name.toLowerCase(), [name, value])
  return Object.fromEntries(entries.values())
}

function absolute(path: string) {
  return isAbsolute(path) && !["\\", "/"].includes(parse(path).root)
}

export function resolveInvocation(
  program: string,
  args: string[],
  overrides?: NodeJS.ProcessEnv,
): { executable: string; args: string[]; env: NodeJS.ProcessEnv } {
  if (process.platform !== "win32")
    return { executable: program, args, env: { ...process.env, ...overrides } }

  const env = windowsEnvironment(overrides)
  const path = Object.entries(env).find(([name]) => name.toLowerCase() === "path")?.[1] ?? ""
  const search = path
    .split(delimiter)
    .map((entry) => entry.replace(/^"(.*)"$/, "$1"))
    .filter(absolute)
  const isFile = (candidate: string) => {
    try {
      return statSync(candidate, { throwIfNoEntry: false })?.isFile()
    } catch (error) {
      // Stale Windows App Execution Aliases can deny stat even when a real tool is later on PATH.
      if (
        error instanceof Error &&
        "code" in error &&
        ["EACCES", "EPERM"].includes(`${error.code}`)
      )
        return false
      throw error
    }
  }
  const find = (name: string) => search.map((directory) => join(directory, name)).find(isFile)

  if (program === "az") {
    const wrapper = search
      .flatMap((directory) => [join(directory, "az.exe"), join(directory, "az.cmd")])
      .find(isFile)
    if (wrapper && extname(wrapper) === ".exe")
      return {
        executable: wrapper,
        args,
        env: windowsEnvironment({ ...overrides, PYTHONUTF8: "1" }),
      }
    if (wrapper) {
      const bin = dirname(wrapper)
      const python = join(bin, "..", "python.exe")
      const folder = basename(bin).toLowerCase()
      const installer = folder === "wbin" ? "MSI" : folder === "bin" ? "ZIP" : undefined
      const size = statSync(wrapper).size
      // Recognize the official layout without executing the batch file or looking up ambient Python.
      if (installer && size <= 4096 && isFile(python)) {
        const launcher = readFileSync(wrapper, "utf8")
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line && !line.startsWith("::"))
          .join("\n")
        const expected = [
          '@IF EXIST "%~dp0\\..\\python.exe" (',
          `SET AZ_INSTALLER=${installer}`,
          '"%~dp0\\..\\python.exe" -IBm azure.cli %*',
          ") ELSE (",
          "echo Failed to load python executable.",
          "exit /b 1",
          ")",
        ].join("\n")
        if (launcher === expected)
          return {
            executable: python,
            args: ["-X", "utf8", "-IBm", "azure.cli", ...args],
            env: windowsEnvironment({ ...overrides, AZ_INSTALLER: installer }),
          }
      }
    }
    throw new CommandLaunchError(
      "Install the official Azure CLI for Windows, then reopen the terminal. Setup could not find a recognized Azure CLI on PATH.",
    )
  }

  const extension = extname(program).toLowerCase()
  const nativeName = extension ? program : `${program}.exe`
  const executable =
    extension && extension !== ".exe" && extension !== ".com"
      ? undefined
      : absolute(nativeName)
        ? isFile(nativeName)
          ? nativeName
          : undefined
        : basename(nativeName) === nativeName
          ? find(nativeName)
          : undefined
  if (!executable)
    throw new CommandLaunchError(
      "On Windows, setup needs a native executable on PATH or an absolute executable path.",
    )
  return { executable, args, env }
}
