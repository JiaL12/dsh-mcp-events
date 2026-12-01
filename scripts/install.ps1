param([string]$InstallDir=$env:DSH_DESKTOP_DIR,[ValidateSet('desktop','sdk')][string]$Profile='desktop',[string]$Package,[string]$StoreDir)
$ErrorActionPreference='Stop'
$dir=& (Join-Path $PSScriptRoot 'desktop-dir.ps1') -InstallDir $InstallDir
$cli=Join-Path $dir 'resources/runtime/cli/bin/dsh.cmd'
$version=& $cli --version
if($LASTEXITCODE -or ($version -join '').Trim() -ne '0.2.2-rc.5'){throw 'This candidate requires DSH 0.2.2-rc.5'}
if(!$Package){
  $source=Split-Path -LiteralPath $PSScriptRoot
  $dist=Join-Path $source 'dist'
  New-Item -ItemType Directory -Force -Path $dist | Out-Null
  Push-Location -LiteralPath $source
  try{
    $packed=& npm.cmd pack --ignore-scripts --silent --pack-destination $dist
    if($LASTEXITCODE){throw 'npm pack failed'}
    $Package=Join-Path $dist ($packed | Select-Object -Last 1)
  }finally{Pop-Location}
}
$file=(Resolve-Path -LiteralPath $Package).Path
$extra=@()
if($StoreDir){$extra+=@('--store-dir',$StoreDir)}
& $cli plugin --profile $Profile add $file --ignore-scripts @extra
if($LASTEXITCODE){throw 'DSH package installation failed'}
if($Profile -eq 'desktop'){
  $listing=& $cli plugin --profile desktop list dsh-mcp-events --depth 0 --json
  if($LASTEXITCODE){throw 'Desktop package list failed'}
  $profileInfo=@(($listing -join [Environment]::NewLine) | ConvertFrom-Json)[0]
  $manifest=Get-Content -Raw -LiteralPath (Join-Path $profileInfo.path 'package.json') | ConvertFrom-Json
  if($profileInfo.dependencies.'dsh-mcp-events'.version -ne '0.3.0-dev.9' -or 'dsh-mcp-events' -notin $manifest.dsh.profile.bundles){throw 'Desktop bundle registration failed'}
}else{
  $tree=& $cli --profile sdk --dump-config
  if($LASTEXITCODE -or !($tree -match 'name: [''"]?dsh-mcp-events')){throw 'SDK profile did not compose the bundle'}
}
Write-Output "Verified dsh-mcp-events in profile $Profile."
