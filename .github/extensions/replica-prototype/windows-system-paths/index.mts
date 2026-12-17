import { realpath } from "node:fs/promises"
import path from "node:path"

// Resolves Windows tools from the system installation, never from PATH, ComSpec, or the working
// directory, which Windows searches before PATH for bare executable names.
export async function windowsSystemPaths() {
  // GLOBALROOT names the boot installation without trusting environment paths or a drive letter.
  const systemRoot = await realpath(String.raw`\\?\GLOBALROOT\SystemRoot`)
  const system32 = path.join(systemRoot, "System32")
  const powershellDirectory = path.join(system32, "WindowsPowerShell", "v1.0")
  return {
    systemRoot,
    system32,
    cmd: path.join(system32, "cmd.exe"),
    netstat: path.join(system32, "NETSTAT.EXE"),
    powershell: path.join(powershellDirectory, "powershell.exe"),
    powershellDirectory,
    // A minimal environment for system tools that must not load user or checkout modules.
    env: {
      SystemRoot: systemRoot,
      WINDIR: systemRoot,
      // Node on Windows inherits PATH from its parent when it is omitted.
      PATH: system32,
      PSModulePath: path.join(powershellDirectory, "Modules"),
    },
  }
}
