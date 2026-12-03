param(
  [Parameter(Mandatory=$true)][string]$Root,
  [string]$InstallDir
)
$ErrorActionPreference='Stop'
if(!$env:DEEPSEEK_API_KEY){throw 'Set DEEPSEEK_API_KEY in the test process environment'}
$rootDir=[IO.Path]::GetFullPath($Root)
if(Test-Path -LiteralPath $rootDir){throw 'Choose a new isolated test directory'}
$desktop=& (Join-Path $PSScriptRoot '../scripts/desktop-dir.ps1') -InstallDir $InstallDir
$sdk=Join-Path $rootDir 'home/profiles/sdk'
$tempDir=Join-Path $rootDir 'tmp'
New-Item -ItemType Directory -Path $sdk,$tempDir | Out-Null
$names=@('DSH_HOME','DSH_ASAR','DSH_MCP_TEST_RUN','SYSTEM_NODE','ELECTRON_RUN_AS_NODE','TMP','TEMP','npm_config_cache')
$old=@{}
foreach($n in $names){$old[$n]=[Environment]::GetEnvironmentVariable($n,'Process')}
try{
  $env:DSH_HOME=Join-Path $rootDir 'home'
  $env:DSH_ASAR=Join-Path $desktop 'resources/app.asar'
  $env:DSH_MCP_TEST_RUN=Join-Path $rootDir 'evidence'
  $env:SYSTEM_NODE=(Get-Command node.exe).Source
  $env:TEMP=$tempDir
  $env:TMP=$tempDir
  $env:npm_config_cache=Join-Path $rootDir 'npm-cache'
  [IO.File]::WriteAllText((Join-Path $sdk 'package.json'),'{"name":"dsh-profile-sdk","private":true,"dependencies":{},"dsh":{"profile":{"bundles":["@deepseek-ai/dsh-base","@deepseek-ai/dsh-sdk-app"]}}}')
  [IO.File]::WriteAllText((Join-Path $sdk 'cordis.yml'),'[]')
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'native-sdk.patch.yml') -Destination (Join-Path $sdk 'cordis.patch.yml')
  Push-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
  try{
    $tgz=& npm.cmd pack --ignore-scripts --silent --pack-destination $rootDir
    if($LASTEXITCODE){throw 'Package build failed'}
    & ./scripts/install.ps1 -Profile sdk -InstallDir $desktop -Package (Join-Path $rootDir ($tgz|Select-Object -Last 1)) -StoreDir (Join-Path $rootDir 'store') | Out-Null
  }finally{Pop-Location}
  $env:ELECTRON_RUN_AS_NODE='1'
  $entry=Join-Path $PSScriptRoot 'native-chat.mjs'
  $p=Start-Process -FilePath (Join-Path $desktop 'DeepSeek Harness.exe') -ArgumentList ('"'+$entry+'"') -WindowStyle Hidden -Wait -PassThru -RedirectStandardError (Join-Path $rootDir 'stderr.local') -RedirectStandardOutput (Join-Path $rootDir 'stdout.local')
  if($p.ExitCode){throw 'Native acceptance failed; inspect the isolated evidence directory'}
  Write-Output (Join-Path $env:DSH_MCP_TEST_RUN 'chat-trace.json')
}finally{
  foreach($n in $names){[Environment]::SetEnvironmentVariable($n,$old[$n],'Process')}
}
