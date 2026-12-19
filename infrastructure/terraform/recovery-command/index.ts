import { quoteWindowsArgument } from "../../installer/command/windows-argument/index.ts"

export function terraformRecoveryCommand(directory: string, dataDirectory: string, args: string[]) {
  const command = [`-chdir=${directory}`, ...args]
  if (process.platform !== "win32") {
    const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`
    const literal = /^(?:import|state|push|errored\.tfstate|-[a-z-]+(?:=[a-z\d]+)?)$/
    const arguments_ = args.map((arg) => (literal.test(arg) ? arg : quote(arg)))
    return `TF_DATA_DIR=${quote(dataDirectory)} terraform ${quote(`-chdir=${directory}`)} ${arguments_.join(" ")}`
  }
  const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
  // Windows PowerShell 5.1 can strip quotes inside arguments to native executables.
  return [
    "& { $terraform = (Get-Command terraform.exe -CommandType Application -ErrorAction Stop).Source;",
    `$start = [Diagnostics.ProcessStartInfo]::new($terraform, ${quote(command.map(quoteWindowsArgument).join(" "))});`,
    "$start.UseShellExecute = $false;",
    `$start.EnvironmentVariables['TF_DATA_DIR'] = ${quote(dataDirectory)};`,
    "$command = [Diagnostics.Process]::Start($start);",
    "try { $command.WaitForExit(); $global:LASTEXITCODE = $command.ExitCode } finally { $command.Dispose() } }",
  ].join(" ")
}
