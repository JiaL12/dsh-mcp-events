# Verification

Node 24 and npm are sufficient for the local reliability suite. From the source root run `npm test`. It uses local SQLite and the Node test runner.

## Local fixture with a real DSH model

On Windows, run these lines in a fresh PowerShell process from the source root. The fixture creates a disposable repository under `evidence`. Supply an existing DeepSeek credential through the environment of this test shell (`DEEPSEEK_API_KEY`); it is used by the native DSH provider. The test makes real model requests.

```powershell
$env:DSH_HOME = Join-Path $PWD 'evidence/runtime-home'
# For a custom Desktop installation, set DSH_DESKTOP_DIR to its application folder.
.\scripts\install.ps1 -Profile sdk
.\demo\run.ps1 -RunName issue-demo-01
```

The local server is a fixture. For a hosted source, see [GitHub acceptance](LIVE.md).

