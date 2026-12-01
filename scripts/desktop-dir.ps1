param([string]$InstallDir=$env:DSH_DESKTOP_DIR)
$ErrorActionPreference='Stop'
$dirs=if($InstallDir){@($InstallDir)}else{
  Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | Where-Object Path | ForEach-Object {Split-Path -LiteralPath $_.Path}
  Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object DisplayName -eq 'DeepSeek Harness' | ForEach-Object {$_.InstallLocation}
  Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness'
}
foreach($dir in ($dirs | ForEach-Object {$_})){
  if($dir -and (Test-Path -LiteralPath (Join-Path $dir 'resources/runtime/cli/bin/dsh.cmd') -PathType Leaf)){
    return (Resolve-Path -LiteralPath $dir).Path
  }
}
throw 'Set DSH_DESKTOP_DIR to the folder containing DeepSeek Harness.exe.'
