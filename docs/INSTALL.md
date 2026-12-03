# Install on Windows

## Install from npm

Use the CLI bundled with DSH Desktop 0.2.2-rc.5. On first use, open Desktop once to initialize its profile, then fully quit before installing from PowerShell.

```powershell
dsh plugin --profile desktop add dsh-mcp-events@1.0.0
```

[Package on npm](https://www.npmjs.com/package/dsh-mcp-events/v/1.0.0)

## Install from a local archive

If the Desktop CLI is on your PATH, initialize and quit Desktop before running these commands from the directory containing the release tarball.

```powershell
dsh plugin --profile desktop add .\dsh-mcp-events-1.0.0.tgz --ignore-scripts
dsh plugin --profile desktop list dsh-mcp-events --depth 0
```

From the source directory, run the following in PowerShell. The script builds a local tarball, invokes the Desktop-bundled CLI and checks the installed package. It detects a running Desktop or the default application folder. For a custom installation set `DSH_DESKTOP_DIR` to the folder containing `DeepSeek Harness.exe`.

```powershell
.\scripts\install.ps1
# With a prebuilt archive (no npm pack step)
.\scripts\install.ps1 -Package .\dist\dsh-mcp-events-1.0.0.tgz
```

Open Desktop once to initialize its profile. In the welcome window you can open the API-key setup and choose to configure it later. Recording events and running a Dry Run work before a model is configured. After its tasks finish, fully quit Desktop before installing. Installation defaults to the Desktop profile and enables zero subscriptions. To trial an isolated profile, open a fresh shell, set `DSH_HOME` to a new directory and add `-Profile sdk`. The SDK profile initializes automatically. A new Desktop home needs the Desktop initialization step.

## Upgrade, rollback and removal

Run the installer from a trusted checkout. Keep the previous tarball and its checksum. In Desktop, pause subscriptions and let in-flight tasks finish. Quit the host, save the profile's `cordis.patch.yml` and copy the private queue database and any SQLite sidecar files together before changing versions. Old routes load with their existing IDs, cursors and wake reservations. RC2 marks the queue as schema 5 when an existing destination is first changed. RC1 can read the pre-change schema 4 backup.

```powershell
.\scripts\install.ps1 -Package .\dist\dsh-mcp-events-1.0.0.tgz
.\scripts\install.ps1 -Action Verify
# Select the previous trusted tarball to roll back the package
.\scripts\install.ps1 -Package .\dist\dsh-mcp-events-0.9.0-dev.1.tgz
.\scripts\install.ps1 -Action Uninstall
```

Uninstall checks that the package and bundle registration are gone. Profile overrides and private receipts stay on disk. An ID-based override as in the example remains dormant after removal and is applied again on reinstall. Disable any additional standalone plugin loader you added manually. Reverting an old database also reverts its replay protection. If any deliveries occurred after the backup, keep the current database and reconcile the affected receipts with upstream before resuming. A downgrade to a build without the authorization recheck also restores that build's behavior. Keep affected subscriptions paused.
