import { realpath } from "node:fs/promises"
import path from "node:path"

import { runCommand } from "../run-command/index.mjs"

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
function Assert-Acl($item, $private, $code, $allowMissing = $false) {
  # The PowerShell filesystem provider can stall in the restricted child environment.
  try {
    $attributes = [IO.File]::GetAttributes($item.FullName)
  } catch [IO.FileNotFoundException] {
    if ($allowMissing) { return }
    throw
  }
  $isDirectory = $item -is [IO.DirectoryInfo]
  if (($attributes -band [IO.FileAttributes]::ReparsePoint) -or
      ([bool]($attributes -band [IO.FileAttributes]::Directory) -ne $isDirectory)) { exit $code }
  $security = $item.GetAccessControl()
  $descriptor = [Security.AccessControl.RawSecurityDescriptor]::new($security.GetSecurityDescriptorBinaryForm(), 0)
  $owner = $descriptor.Owner.Value
  if ($null -eq $descriptor.DiscretionaryAcl -or
      ($owner -notin $trusted -and ($private -or $owner -ne $trustedInstaller))) { exit $code }
  $inheritsPrivateRules = $false
  foreach ($ace in $descriptor.DiscretionaryAcl) {
    if ($ace.AceType -eq [Security.AccessControl.AceType]::AccessDenied) { continue }
    if ($ace.AceType -ne [Security.AccessControl.AceType]::AccessAllowed) { exit $code }
    if ($ace.SecurityIdentifier.Value -in $trusted) {
      if (([int]$ace.AceFlags -band $childInheritance) -eq $childInheritance -and $ace.SecurityIdentifier.Value -eq $user) {
        $inheritsPrivateRules = $true
      }
      continue
    }
    if (-not $private -and $ace.SecurityIdentifier.Value -eq $trustedInstaller) { continue }
    if ($private -or (-not ([int]$ace.AceFlags -band [int][Security.AccessControl.AceFlags]::InheritOnly) -and
                      ($ace.AccessMask -band $unsafeAncestorRights))) { exit $code }
  }
  if ($private -and $isDirectory -and -not $inheritsPrivateRules) { exit $code }
}
$directory = [IO.DirectoryInfo]::new($env:REPLICA_CANVAS_ACL_DIRECTORY)
$drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($directory.FullName))
if ($drive.DriveType -ne [IO.DriveType]::Fixed) { exit 3 }
Assert-Acl $directory $true 3
for ($parent = $directory.Parent; $parent; $parent = $parent.Parent) {
  Assert-Acl $parent $false 3
}
if ($env:REPLICA_CANVAS_ACL_FILE) {
  $item = [IO.FileInfo]::new($env:REPLICA_CANVAS_ACL_FILE)
  Assert-Acl $item $true 4 ($env:REPLICA_CANVAS_ACL_ALLOW_MISSING -eq '1')
}
`,
  "utf16le",
).toString("base64")

export async function assertWindowsStoreAcl(
  directory: string,
  file?: { path: string; allowMissing?: boolean },
) {
  // Resolve the system installation without trusting environment paths or assuming a boot drive.
  const systemRoot = await realpath(String.raw`\\?\GLOBALROOT\SystemRoot`)
  const systemDirectory = path.join(systemRoot, "System32")
  const powershell = path.join(systemDirectory, "WindowsPowerShell", "v1.0")

  const result = await runCommand(
    path.join(powershell, "powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", checkAcl],
    powershell,
    {
      env: {
        SystemRoot: systemRoot,
        WINDIR: systemRoot,
        // Node on Windows inherits PATH from its parent when it is omitted.
        PATH: systemDirectory,
        PSModulePath: path.join(powershell, "Modules"),
        REPLICA_CANVAS_ACL_DIRECTORY: path.resolve(directory),
        REPLICA_CANVAS_ACL_FILE: file ? path.resolve(file.path) : "",
        REPLICA_CANVAS_ACL_ALLOW_MISSING: file?.allowMissing ? "1" : "0",
      },
    },
  )
  if (result.ok) return
  if (result.exitCode === 3) throw new Error("Canvas credential directory is not private.")
  if (result.exitCode === 4) throw new Error("Canvas credential file is not private.")
  throw new Error("Could not verify the Windows access controls for the canvas credential store.")
}
