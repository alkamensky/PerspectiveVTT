param(
  [ValidateRange(1024, 65535)][int]$Port = 30000,
  [string]$NodePath = '',
  [switch]$AllowRunning,
  [switch]$Elevated
)
$ErrorActionPreference = 'Stop'
try {
  if (-not $NodePath) { $NodePath = (Get-Command node -ErrorAction Stop).Source }
  if (-not (Test-Path -LiteralPath $NodePath -PathType Leaf)) { throw 'Node.js executable was not found.' }
  $occupiedListeners = if ($AllowRunning) { @() } else { @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in @($Port, 5173) } | Select-Object LocalPort, OwningProcess -Unique) }
  if ($occupiedListeners.Count) {
    $occupiedDetails = foreach ($listener in $occupiedListeners) {
      $ownerProcess = Get-Process -Id $listener.OwningProcess -ErrorAction SilentlyContinue
      $ownerName = if ($ownerProcess) { $ownerProcess.ProcessName } else { 'unknown process' }
      "TCP $($listener.LocalPort): $ownerName (PID $($listener.OwningProcess))"
    }
    throw "Port already in use: $($occupiedDetails -join '; '). Port 5173 belongs to the local game UI; close the previous PerspectiveVTT process. If the game port $Port is occupied, close the application listed for that port. No process was stopped automatically."
  }
  $hashAlgorithm = [Security.Cryptography.SHA256]::Create()
  try { $nodeHash = ([BitConverter]::ToString($hashAlgorithm.ComputeHash([Text.Encoding]::UTF8.GetBytes($NodePath)))).Replace('-', '').Substring(0, 12) }
  finally { $hashAlgorithm.Dispose() }
  $ruleName = "HOLLOWTABLE-Direct-TCP-$Port-$nodeHash"
  $existingRule = Get-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue
  if ($existingRule -and [string]$existingRule.Enabled -eq 'True' -and [string]$existingRule.Action -eq 'Allow' -and [string]$existingRule.Direction -eq 'Inbound') {
    $existingPort = $existingRule | Get-NetFirewallPortFilter
    $existingProgram = $existingRule | Get-NetFirewallApplicationFilter
    if ([string]$existingPort.LocalPort -eq [string]$Port -and [string]$existingPort.Protocol -in @('TCP', '6') -and $existingProgram.Program -eq $NodePath) { Write-Output "PerspectiveVTT: game port rule already configured."; exit 0 }
  }
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = [Security.Principal.WindowsPrincipal]::new($identity)
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    if ($Elevated) { throw 'Administrator permission was not granted.' }
    $quotedScript = $PSCommandPath.Replace("'", "''")
    $quotedNode = $NodePath.Replace("'", "''")
    $runningFlag = if ($AllowRunning) { ' -AllowRunning' } else { '' }
    $invocation = "& '$quotedScript' -Port $Port -NodePath '$quotedNode' -Elevated$runningFlag"
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($invocation))
    $setup = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', $encoded) -Verb RunAs -WindowStyle Hidden -Wait -PassThru
    if ($setup.ExitCode -ne 0) { throw 'Windows firewall setup failed. Run this script as administrator to see the detailed error.' }
    Write-Output "PerspectiveVTT: inbound TCP $Port allowed for $NodePath."
    exit 0
  }
  if (Get-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue) {
    Remove-NetFirewallRule -Name $ruleName | Out-Null
  }
  New-NetFirewallRule -Name $ruleName -DisplayName "PerspectiveVTT direct game TCP $Port" -Group 'HOLLOWTABLE' -Direction Inbound -Action Allow -Enabled True -Profile Any -Protocol TCP -LocalPort $Port -Program $NodePath | Out-Null
  Write-Output "PerspectiveVTT: allowed only inbound TCP $Port for $NodePath. Other firewall rules were not changed."
  exit 0
} catch {
  [Console]::Error.WriteLine('PerspectiveVTT: ' + $_.Exception.Message)
  exit 1
}
