param([Parameter(Mandatory=$true)][ValidatePattern('^[a-z0-9-]+$')][string]$RunName)
$ErrorActionPreference='Stop'
$root=Split-Path -LiteralPath $PSScriptRoot
$run=Join-Path $root "evidence\$RunName"
if (Test-Path -LiteralPath $run) {throw 'Evidence directory already exists'}
New-Item -ItemType Directory -Path $run,"$run\repo","$run\tmp" | Out-Null
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
icacls.exe $run /grant "*${sid}:(OI)(CI)F" | Out-Null
if($LASTEXITCODE -ne 0){throw 'Could not set the test-only ACL'}
$app=& (Join-Path $root 'scripts/desktop-dir.ps1')
if(!$env:DEEPSEEK_API_KEY){throw 'Set DEEPSEEK_API_KEY in this demo shell.'}
$env:DSH_HOME=Join-Path $root 'evidence\runtime-home'
$env:DSH_MCP_TEST_RUN=$run
$env:DEMO_NODE=(Get-Command node.exe).Source
$env:DEMO_GIT=(Get-Command git.exe).Source
$env:DSH_ASAR=Join-Path $app 'resources\app.asar'
$env:DSH_TELEMETRY_DISABLED='1'
$env:ELECTRON_RUN_AS_NODE='1'
$env:TEMP=Join-Path $run 'tmp'
$env:TMP=$env:TEMP
$env:NO_PROXY=(@($env:NO_PROXY,'localhost,127.0.0.1,::1') -join ',')
$patch=Join-Path $env:DSH_HOME 'profiles\sdk\cordis.patch.yml'
$existing=[IO.File]::ReadAllText($patch)
$existingSettings=([regex]::Replace($existing,'(?m)^\s*#[^\r\n]*','')).Trim()
if($existingSettings -ne '[]' -and $existingSettings -ne '') {throw 'Isolated SDK patch already contains settings'}
$configuration=@"
- id: llm-deepseek
  config:
    baseURL: https://api.deepseek.com/anthropic
    apiKeyEnv: DEEPSEEK_API_KEY
- id: sdk-jsonrpc-server
  disabled: true
- id: session-log-deepseek
  config:
    enabled: false
"@
$configuration += @"

- id: mcp-events
  disabled: true
"@
[IO.File]::WriteAllText($patch,$configuration,[Text.UTF8Encoding]::new($false))
$runner=Join-Path $PSScriptRoot 'dsh-issue-demo.mjs'
$process=$null
try {
  $process=Start-Process -FilePath (Join-Path $app 'DeepSeek Harness.exe') -ArgumentList @('--expose-internals',('"'+$runner+'"')) -PassThru -WindowStyle Hidden -WorkingDirectory "$run\repo" -RedirectStandardOutput "$run\dsh.stdout.log" -RedirectStandardError "$run\dsh.stderr.log"
  if(!$process.WaitForExit(115000)) { $process.Kill($true); $process.WaitForExit(); throw 'Integration test exceeded 115 seconds' }
  Get-Content -LiteralPath "$run\dsh.stdout.log"
  Get-Content -LiteralPath "$run\dsh.stderr.log"
  exit $process.ExitCode
} finally {
  [IO.File]::WriteAllText($patch,$existing,[Text.UTF8Encoding]::new($false))
}
