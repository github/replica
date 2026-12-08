import { spawn } from "node:child_process"
import { realpath } from "node:fs/promises"
import { Socket } from "node:net"
import path from "node:path"

const checkAcl = Buffer.from(
  `
$ErrorActionPreference = 'Stop'
$user = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$trusted = @($user, 'S-1-5-18', 'S-1-5-32-544')
$trustedInstaller = 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464'
# Public ancestors may be traversable, but other users must not be able to replace a store path.
$unsafeAncestorRights = 0x50000000 -bor [int][Security.AccessControl.FileSystemRights](
  'DeleteSubdirectoriesAndFiles, Delete, ChangePermissions, TakeOwnership, WriteAttributes, WriteExtendedAttributes')
$childInheritance = [int][Security.AccessControl.AceFlags]'ObjectInherit, ContainerInherit'
$encoding = [Text.UnicodeEncoding]::new($false, $false, $true)
function Test-Acl($item, $private, $allowMissing = $false) {
  # The PowerShell filesystem provider can stall in the restricted child environment.
  try {
    $attributes = [IO.File]::GetAttributes($item.FullName)
  } catch [IO.FileNotFoundException] {
    if ($allowMissing) { return $true }
    throw
  }
  $isDirectory = $item -is [IO.DirectoryInfo]
  if (($attributes -band [IO.FileAttributes]::ReparsePoint) -or
      ([bool]($attributes -band [IO.FileAttributes]::Directory) -ne $isDirectory)) { return $false }
  $security = $item.GetAccessControl()
  $descriptor = [Security.AccessControl.RawSecurityDescriptor]::new($security.GetSecurityDescriptorBinaryForm(), 0)
  $owner = $descriptor.Owner.Value
  if ($null -eq $descriptor.DiscretionaryAcl -or
      ($owner -notin $trusted -and ($private -or $owner -ne $trustedInstaller))) { return $false }
  $inheritsPrivateRules = $false
  foreach ($ace in $descriptor.DiscretionaryAcl) {
    if ($ace.AceType -eq [Security.AccessControl.AceType]::AccessDenied) { continue }
    if ($ace.AceType -ne [Security.AccessControl.AceType]::AccessAllowed) { return $false }
    if ($ace.SecurityIdentifier.Value -in $trusted) {
      if (([int]$ace.AceFlags -band $childInheritance) -eq $childInheritance -and $ace.SecurityIdentifier.Value -eq $user) {
        $inheritsPrivateRules = $true
      }
      continue
    }
    if (-not $private -and $ace.SecurityIdentifier.Value -eq $trustedInstaller) { continue }
    if ($private -or (-not ([int]$ace.AceFlags -band [int][Security.AccessControl.AceFlags]::InheritOnly) -and
                      ($ace.AccessMask -band $unsafeAncestorRights))) { return $false }
  }
  return (-not ($private -and $isDirectory -and -not $inheritsPrivateRules))
}
function Test-Store($request) {
  $fields = $request.Split('|')
  if ($fields.Length -ne 3 -or ($fields[2] -notin '0', '1')) { return 1 }
  $directory = [IO.DirectoryInfo]::new($encoding.GetString([Convert]::FromBase64String($fields[0])))
  $drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($directory.FullName))
  if ($drive.DriveType -ne [IO.DriveType]::Fixed -or -not (Test-Acl $directory $true)) { return 3 }
  for ($parent = $directory.Parent; $parent; $parent = $parent.Parent) {
    if (-not (Test-Acl $parent $false)) { return 3 }
  }
  if ($fields[1]) {
    $file = [IO.FileInfo]::new($encoding.GetString([Convert]::FromBase64String($fields[1])))
    if (-not (Test-Acl $file $true ($fields[2] -eq '1'))) { return 4 }
  }
  return 0
}
while ($null -ne ($request = [Console]::ReadLine())) {
  try { $result = Test-Store $request } catch { $result = 1 }
  [Console]::WriteLine($result)
}
`,
  "utf16le",
).toString("base64")

type Verifier = { check(request: string): Promise<number> }
let verifier: Verifier | undefined
let checks: Promise<unknown> = Promise.resolve()
const verificationError =
  "Could not verify the Windows access controls for the canvas credential store."

export async function assertWindowsStoreAcl(
  directory: string,
  file?: { path: string; allowMissing?: boolean },
) {
  function encodePath(value: string) {
    return Buffer.from(path.resolve(value), "utf16le").toString("base64")
  }
  const request = `${encodePath(directory)}|${file ? encodePath(file.path) : ""}|${file?.allowMissing ? 1 : 0}\n`
  // Each reply belongs to one check. A failed check must not poison the queue or be replayed.
  const next = checks.then(async () => {
    verifier ??= await startVerifier()
    return verifier.check(request)
  })
  checks = next.catch(() => {})
  const result = await next
  if (result === 3) throw new Error("Canvas credential directory is not private.")
  if (result === 4) throw new Error("Canvas credential file is not private.")
  if (result !== 0) throw new Error(verificationError)
}

async function startVerifier(): Promise<Verifier> {
  // Resolve the system installation without trusting environment paths or assuming a boot drive.
  const systemRoot = await realpath(String.raw`\\?\GLOBALROOT\SystemRoot`)
  const systemDirectory = path.join(systemRoot, "System32")
  const powershell = path.join(systemDirectory, "WindowsPowerShell", "v1.0")
  const child = spawn(
    path.join(powershell, "powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", checkAcl],
    {
      cwd: powershell,
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
      env: {
        SystemRoot: systemRoot,
        WINDIR: systemRoot,
        // Node on Windows inherits PATH from its parent when it is omitted.
        PATH: systemDirectory,
        PSModulePath: path.join(powershell, "Modules"),
      },
    },
  )
  let stopped = false
  let pending:
    | { resolve: (code: number) => void; reject: (error: Error) => void; timeout: NodeJS.Timeout }
    | undefined
  let reply = ""
  let idle: NodeJS.Timeout | undefined
  function stop() {
    if (stopped) return
    stopped = true
    if (verifier === worker) verifier = undefined
    clearTimeout(idle)
    if (pending) {
      clearTimeout(pending.timeout)
      pending.reject(new Error(verificationError))
      pending = undefined
    }
    child.stdin.destroy()
    child.stdout.destroy()
    child.kill()
  }
  const worker: Verifier = {
    check(request) {
      if (stopped) return Promise.reject(new Error(verificationError))
      clearTimeout(idle)
      reply = ""
      return new Promise<number>((resolve, reject) => {
        pending = { resolve, reject, timeout: setTimeout(stop, 10_000) }
        child.stdin.write(request)
      })
    },
  }
  child.on("error", stop)
  child.once("exit", stop)
  child.stdin.on("error", stop)
  child.stdout.on("error", stop)
  child.stdout.once("end", stop)
  child.stdout.setEncoding("utf8").on("data", (value: string) => {
    reply += value
    if (!pending || reply.length > 3 || !/^[034]\r?\n?$/.test(reply)) return stop()
    if (!reply.endsWith("\n")) return
    clearTimeout(pending.timeout)
    pending.resolve(Number(reply[0]))
    pending = undefined
    idle = setTimeout(stop, 60_000).unref()
  })
  // A pending check keeps Node alive via its deadline, not through an idle child or its pipes.
  child.unref()
  for (const pipe of [child.stdin, child.stdout]) if (pipe instanceof Socket) pipe.unref()
  return worker
}
