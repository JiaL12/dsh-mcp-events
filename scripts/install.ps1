param(
  [string]$InstallDir=$env:DSH_DESKTOP_DIR,
  [ValidateSet('desktop','sdk')][string]$Profile='desktop',
  [ValidateSet('Install','Verify','Uninstall')][string]$Action='Install',
  [string]$Package,
  [string]$StoreDir
)
$ErrorActionPreference='Stop'
if($Package -and $Action -ne 'Install'){throw '-Package is only used with Install'}
$dir=& (Join-Path $PSScriptRoot 'desktop-dir.ps1') -InstallDir $InstallDir
$cli=Join-Path $dir 'resources/runtime/cli/bin/dsh.cmd'
$version=& $cli --version
if($LASTEXITCODE -or ($version -join '').Trim() -ne '0.2.2-rc.5'){throw 'This preview requires DSH 0.2.2-rc.5'}
$extra=@()
if($StoreDir){$extra+=@('--store-dir',$StoreDir)}

function Read-Registration {
  $listing=& $cli plugin --profile $Profile list dsh-mcp-events --depth 0 --json
  if($LASTEXITCODE){throw "Could not inspect the $Profile profile"}
  $info=@(($listing -join [Environment]::NewLine) | ConvertFrom-Json)[0]
  $manifest=Get-Content -Raw -LiteralPath (Join-Path $info.path 'package.json') | ConvertFrom-Json
  [PSCustomObject]@{
    Version=$info.dependencies.'dsh-mcp-events'.version
    Bundled=('dsh-mcp-events' -in $manifest.dsh.profile.bundles)
  }
}

if($Action -eq 'Uninstall'){
  $entry=Read-Registration
  if($entry.Version -or $entry.Bundled){
    & $cli plugin --profile $Profile remove dsh-mcp-events --config.ignore-scripts=true @extra
    if($LASTEXITCODE){throw 'DSH package removal failed'}
    $entry=Read-Registration
    if($entry.Version -or $entry.Bundled){throw 'Plugin still registered after removal'}
  }
  Write-Output "Verified removal from $Profile. Subscription overrides and the queue are retained."
  return
}

if($Action -eq 'Install'){
  if(!$Package){
    $source=Split-Path -LiteralPath $PSScriptRoot
    $dist=Join-Path $source 'dist'
    New-Item -ItemType Directory -Force -Path $dist | Out-Null
    Push-Location -LiteralPath $source
    try {
      # npm pack writes to its cache even for a dependency-free, local archive.
      $cache=if($env:npm_config_cache){$env:npm_config_cache}else{Join-Path $dist '.npm-cache'}
      $packed=& npm.cmd pack --offline --ignore-scripts --silent --cache $cache --pack-destination $dist
      if($LASTEXITCODE){throw 'npm pack failed'}
      $Package=Join-Path $dist ($packed | Select-Object -Last 1)
    } finally {Pop-Location}
  }
  $file=(Resolve-Path -LiteralPath $Package).Path
  # Inspect the manifest without extracting archive entries into the profile.
  $raw=& tar.exe -xOzf $file package/package.json
  if($LASTEXITCODE){throw 'Cannot read package manifest'}
  $candidate=($raw -join [Environment]::NewLine) | ConvertFrom-Json
  if($candidate.name -cne 'dsh-mcp-events' -or !$candidate.version -or $candidate.engines.dsh -ne '0.2.2-rc.5'){
    throw 'Expected a dsh-mcp-events archive for Desktop 0.2.2-rc.5'
  }
  & $cli plugin --profile $Profile add $file --ignore-scripts @extra
  if($LASTEXITCODE){throw 'DSH package installation failed'}
}
$entry=Read-Registration
if(!$entry.Version -or !$entry.Bundled){throw "Missing package or bundle registration in $Profile"}
if($Action -eq 'Install' -and $entry.Version -cne $candidate.version){throw 'Installed version differs from the selected archive'}
if($Profile -eq 'sdk'){
  $tree=& $cli --profile sdk --dump-config
  if($LASTEXITCODE -or !($tree -match 'name: [''"]?dsh-mcp-events')){throw 'SDK profile did not compose the bundle'}
}
Write-Output "Verified dsh-mcp-events $($entry.Version) in profile $Profile."
