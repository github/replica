import { realpathSync } from "node:fs"
import { join } from "node:path"

export function windowsPowerShell(script: string) {
  const root = realpathSync.native(String.raw`\\?\GLOBALROOT\SystemRoot`)
  const system32 = join(root, "System32")
  const directory = join(system32, "WindowsPowerShell", "v1.0")
  return {
    executable: join(directory, "powershell.exe"),
    args: [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-EncodedCommand",
      Buffer.from(script, "utf16le").toString("base64"),
    ],
    cwd: system32,
    env: {
      SystemRoot: root,
      WINDIR: root,
      PATH: system32,
      PSModulePath: join(directory, "Modules"),
    },
  }
}
