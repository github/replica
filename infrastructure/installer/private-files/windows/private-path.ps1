$ErrorActionPreference = 'Stop'
$user = [Security.Principal.WindowsIdentity]::GetCurrent().User
$trusted = @($user.Value, 'S-1-5-18', 'S-1-5-32-544')
$trustedInstaller = 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464'
$inherits = [int][Security.AccessControl.AceFlags]'ObjectInherit, ContainerInherit'
# Public ancestors may be traversed but must not let other users substitute a path.
$unsafe = 0x50000000 -bor [int][Security.AccessControl.FileSystemRights](
  'DeleteSubdirectoriesAndFiles, Delete, ChangePermissions, TakeOwnership, WriteAttributes, WriteExtendedAttributes')

function Get-Attributes($item) {
  try { return [IO.File]::GetAttributes($item.FullName) }
  catch [IO.FileNotFoundException], [IO.DirectoryNotFoundException] { return $null }
}

function Test-PrivatePath($item, $attributes, $private) {
  $directory = $item -is [IO.DirectoryInfo]
  if (($attributes -band [IO.FileAttributes]::ReparsePoint) -or
      ([bool]($attributes -band [IO.FileAttributes]::Directory) -ne $directory)) { return $false }
  $security = $item.GetAccessControl()
  $acl = [Security.AccessControl.RawSecurityDescriptor]::new($security.GetSecurityDescriptorBinaryForm(), 0)
  if ($null -eq $acl.DiscretionaryAcl -or
      ($acl.Owner.Value -notin $trusted -and ($private -or $acl.Owner.Value -ne $trustedInstaller))) { return $false }
  $inheritsUser = $false
  foreach ($ace in $acl.DiscretionaryAcl) {
    if ($ace.AceType -eq [Security.AccessControl.AceType]::AccessDenied) { continue }
    if ($ace.AceType -ne [Security.AccessControl.AceType]::AccessAllowed) { return $false }
    if ($ace.SecurityIdentifier.Value -in $trusted) {
      if ($ace.SecurityIdentifier.Value -eq $user.Value -and ([int]$ace.AceFlags -band $inherits) -eq $inherits) {
        $inheritsUser = $true
      }
      continue
    }
    if (-not $private -and $ace.SecurityIdentifier.Value -eq $trustedInstaller) { continue }
    if ($private -or (-not ([int]$ace.AceFlags -band [int][Security.AccessControl.AceFlags]::InheritOnly) -and
                      ($ace.AccessMask -band $unsafe))) { return $false }
  }
  return (-not ($private -and $directory) -or $inheritsUser)
}

function New-PrivateAcl {
  $acl = [Security.AccessControl.DirectorySecurity]::new()
  $acl.SetOwner($user)
  $acl.SetAccessRuleProtection($true, $false)
  foreach ($sid in $trusted) {
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
      [Security.Principal.SecurityIdentifier]::new($sid), 'FullControl',
      'ObjectInherit, ContainerInherit', 'None', 'Allow'))
  }
  return $acl
}

function Test-Request($request) {
  $fields = $request.Split('|')
  if ($fields.Length -ne 3 -or $fields[1] -notin @('directory', 'file') -or $fields[2] -notin @('0', '1')) { return 1 }
  $path = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($fields[0]))
  if ($path -notmatch '^[A-Za-z]:\\' -or $path.Substring(3).Contains(':')) { return 3 }
  $drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($path))
  if ($drive.DriveType -ne [IO.DriveType]::Fixed -or $drive.DriveFormat -ne 'NTFS') { return 3 }
  if ($fields[1] -eq 'directory') { $item = [IO.DirectoryInfo]::new($path) }
  else { $item = [IO.FileInfo]::new($path) }
  $chain = [Collections.Generic.Stack[IO.FileSystemInfo]]::new()
  $chain.Push($item)
  if ($item -is [IO.DirectoryInfo]) { $parent = $item.Parent }
  else { $parent = $item.Directory }
  for (; $null -ne $parent; $parent = $parent.Parent) {
    $chain.Push($parent)
  }
  $acl = $null
  foreach ($entry in $chain) {
    $attributes = Get-Attributes $entry
    $private = $entry -eq $item
    if ($null -eq $attributes) {
      if ($fields[2] -ne '1' -or $entry -isnot [IO.DirectoryInfo]) { return 2 }
      if ($null -eq $acl) { $acl = New-PrivateAcl }
      $entry = [IO.Directory]::CreateDirectory($entry.FullName, $acl)
      $attributes = Get-Attributes $entry
      $private = $true
    }
    if ($null -eq $attributes -or -not (Test-PrivatePath $entry $attributes $private)) { return 3 }
  }
  return 0
}

while ($null -ne ($request = [Console]::ReadLine())) {
  try { $status = Test-Request $request } catch { $status = 1 }
  [Console]::WriteLine($status)
}
