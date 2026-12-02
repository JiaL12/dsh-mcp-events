param(
  [Parameter(Mandatory=$true)][string]$Root,
  [Parameter(Mandatory=$true)][string]$EverythingEntry,
  [string]$InstallDir,
  [string]$Package,
  [ValidateSet('http','stdio')][string]$ConnectionType='http'
)
$ErrorActionPreference='Stop'
if (-not $env:DEEPSEEK_API_KEY) {throw 'Provide DEEPSEEK_API_KEY in the test process environment'}
$dest=[IO.Path]::GetFullPath($Root)
if (Test-Path -LiteralPath $dest) {throw 'Use a new test directory'}
$server=(Resolve-Path -LiteralPath $EverythingEntry).Path
$repo=Split-Path -Parent $PSScriptRoot
$desktop=& (Join-Path $repo 'scripts/desktop-dir.ps1') -InstallDir $InstallDir
New-Item -ItemType Directory -Path $dest | Out-Null
# Keep environment overrides scoped to this benchmark, even when invoked from an interactive shell.
$names=@('DSH_HOME','TEMP','TMP','npm_config_cache','DSH_ASAR','DSH_MCP_TEST_RUN','EVERYTHING_ENTRY','SYSTEM_NODE','ELECTRON_RUN_AS_NODE')
$prior=@{}
foreach($name in $names){$prior[$name]=[Environment]::GetEnvironmentVariable($name,'Process')}
try {
  $env:DSH_HOME=Join-Path $dest 'home'
  $env:TEMP=Join-Path $dest 'tmp'
  $env:TMP=$env:TEMP
  $env:npm_config_cache=Join-Path $dest 'npm-cache'
  $sdk=Join-Path $env:DSH_HOME 'profiles/sdk'
  New-Item -ItemType Directory -Path $sdk,$env:TEMP | Out-Null
  $utf8=New-Object Text.UTF8Encoding($false)
  [IO.File]::WriteAllText((Join-Path $sdk 'package.json'),'{"name":"dsh-profile-sdk","private":true,"dependencies":{},"dsh":{"profile":{"bundles":["@deepseek-ai/dsh-base","@deepseek-ai/dsh-sdk-app"]}}}',$utf8)
  [IO.File]::WriteAllText((Join-Path $sdk 'cordis.yml'),'[]',$utf8)
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'native-sdk.patch.yml') -Destination (Join-Path $sdk 'cordis.patch.yml')
  if(!$Package){
    Push-Location -LiteralPath $repo
    try{
      $name=& npm.cmd pack --ignore-scripts --silent --pack-destination $dest
      if($LASTEXITCODE){throw 'Package build failed'}
      $Package=Join-Path $dest ($name | Select-Object -Last 1)
    }finally{Pop-Location}
  }
  $pkg=(Resolve-Path -LiteralPath $Package).Path
  & (Join-Path $repo 'scripts/install.ps1') -InstallDir $desktop -Package $pkg -Profile sdk -StoreDir (Join-Path $dest 'store') | Out-Null
  $env:DSH_ASAR=Join-Path $desktop 'resources/app.asar'
  $env:DSH_MCP_TEST_RUN=Join-Path $dest 'evidence'
  $env:EVERYTHING_ENTRY=$server
  $env:SYSTEM_NODE=(Get-Command node.exe).Source
  $env:ELECTRON_RUN_AS_NODE='1'
  $entry=Join-Path $PSScriptRoot 'native-push.mjs'
  $process=Start-Process -FilePath (Join-Path $desktop 'DeepSeek Harness.exe') -ArgumentList ('"'+$entry+'" '+$ConnectionType) -WindowStyle Hidden -Wait -PassThru -RedirectStandardError (Join-Path $dest 'stderr.local') -RedirectStandardOutput (Join-Path $dest 'stdout.local')
  if($process.ExitCode){throw "Native test failed with exit code $($process.ExitCode); inspect the isolated local logs"}
  $trace=Get-Content -LiteralPath (Join-Path $env:DSH_MCP_TEST_RUN 'trace.json') -Raw | ConvertFrom-Json
  if($trace.transport -ne $ConnectionType -or $trace.receipt.verification -ne 'verified' -or
     $trace.liveAfterDispose -ne 0 -or $trace.nativeEvents[-1].type -ne 'turn/end'){
    throw 'Missing completed native turn, artifact verification or transport cleanup'
  }
  [PSCustomObject]@{ PackageSHA256=(Get-FileHash -LiteralPath $pkg).Hash;Evidence=$env:DSH_MCP_TEST_RUN;Verification=$trace.receipt.verification }
} finally {
  foreach($name in $names){[Environment]::SetEnvironmentVariable($name,$prior[$name],'Process')}
}
