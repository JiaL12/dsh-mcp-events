# dsh-mcp-events

[Start here: connect a service, receive an event and authorize a task, with four setup recipes](docs/GUIDE.md)

V1.0 release candidate for Desktop 0.2.2-rc.5. Open Plugins → dsh-mcp-events → Included components → dsh-mcp-events. Save a connection and credential reference, discover events, then choose a Session, workspace and sandbox. Subscriptions start in observation mode unless you explicitly authorize a wake and its task. You can authorize creation of a missing Session. Pause preserves the cursor and queued work. History tracks delivery, the native turn outcome and an optional changed-file/required-text check separately.

V0.6 retains schema version 4 and updates query indexes. For rollback, stop the plugin and back up the database before upgrading. In-flight jobs retain the verification instructions originally sent to the host. A running Session keeps its slot after observation times out. Jobs sharing a verification file run sequentially.

[Poll, Push and opt-in Webhook delivery](docs/TRANSPORTS.md)

[Capability matrix](docs/RC-COMPATIBILITY.md) · [Draft host API RFC](docs/HOST-RFC.md)

## Try a subscription safely

1. Add a connection in the component settings. Enter an MCP URL or copy an eligible Streamable HTTP entry from the host. Save it, then test discovery. A named credential stays in the DSH credential store. For an independent local server, select **stdio**, enter an absolute executable and working directory, review the argument array and credential scope, then authorize the process. [Local server setup](docs/STDIO.md)
2. Choose Subscribe to this connection, select an advertised event and leave the first subscription in record-only mode. Configure the mapped fields, enter a sample and run the offline check before saving. A simulated eligible result describes the local policy for this sample. Actual delivery also requires upstream authorization, capacity and host permission.
3. Open the receipt after an event arrives. A handed-off event can be traced to its native Session, with a copyable message ID and, when confirmed by the host log, the turn number, timestamp and event sequence. The troubleshooting panel prepares a shareable JSON summary before you download it.

For a backlog, pause the subscription and review the count of pending events before confirming a disposition. [Operator recovery](docs/OPERATIONS.md) · [Ecosystem compatibility](docs/ECOSYSTEM.md)

## From a GitHub Issue to a local diagnosis

A maintainer can authorize one Session to investigate new Issues in a test repository. When a reporter says an empty title crashes a form, the Session can read that Issue and write a local report separating the observation, likely cause and a proposed regression test.

V0.3 was tested by requesting a real GitHub redelivery of the opened event for a test Issue. DeepSeek Flash made three successful model requests, used the host’s scoped Issue reader and report writer, and wrote a diagnosis containing the incident reference from the Issue body. The native turn completed. Independent file hashing matched the plugin’s verifier. A separate Desktop run used the same delivery to create a Session and, after a cold restart, restored its exact ID with creation disabled. [Acceptance procedure](docs/LIVE.md)

**Architecture**　GitHub → Hookdeck → authenticated Bridge Poll → SQLite cursor and receipt → Session and sandbox checks → Agent turn → optional result verification. The host must be running. Uncertain handoffs require operator review. [Architecture and recovery](docs/ARCHITECTURE.md)

## Install on Windows

If the Desktop CLI is already on your PATH and you have downloaded the candidate tarball, first initialize and quit Desktop as described below. Run the two commands from the download directory.

```powershell
dsh plugin --profile desktop add .\dsh-mcp-events-1.0.0-rc.4.tgz --ignore-scripts
dsh plugin --profile desktop list dsh-mcp-events --depth 0
```

From the source directory, run the following in PowerShell. The script builds a local tarball, invokes the Desktop-bundled CLI and checks the installed package. It detects a running Desktop or the default application folder. For a custom installation set `DSH_DESKTOP_DIR` to the folder containing `DeepSeek Harness.exe`.

```powershell
.\scripts\install.ps1
# With a prebuilt archive (no npm pack step)
.\scripts\install.ps1 -Package .\dist\dsh-mcp-events-1.0.0-rc.4.tgz
```

Open Desktop once to initialize its profile. In the welcome window you can open the API-key setup and choose to configure it later. Recording events and running a Dry Run work before a model is configured. After its tasks finish, fully quit Desktop before installing. Installation defaults to the Desktop profile and enables zero subscriptions. To trial an isolated profile, open a fresh shell, set `DSH_HOME` to a new directory and add `-Profile sdk`. The SDK profile initializes automatically. A new Desktop home needs the Desktop initialization step.

## Optional GitHub example using YAML

Skip this example if you have already saved the subscription in the native settings. Configure each subscription ID once.

1. Open a diagnostic Session. Obtain its exact ID from the host's session details or its session-log header. Use a dedicated local workspace and its existing sandbox mode.
2. Append the rule from [example.patch.yml](docs/example.patch.yml) to the selected profile's `cordis.patch.yml` under `DSH_HOME/profiles/<profile>` (default home `~/.dsh`). An empty patch list `[]` can be replaced with the rule. Keep existing list entries. Fill the endpoint, repository in both locations, actual session ID, workspace and a private state file outside that workspace.
3. Set `BRIDGE_MCP_SECRET` in DSH's credential store or the launching process environment. For a GitHub diagnostic, pre-authorize a read-only Issue tool and a report location. Review [security](SECURITY.md) and [GitHub acceptance](docs/LIVE.md).
4. Run the bundled CLI with `plugin --profile desktop list dsh-mcp-events --depth 0` to verify the package. Reopen Desktop and check its plugin status. The SDK supports `--profile sdk --dump-config` for composition. Initialize polling before opening the test Issue. Verify the report, its Issue number and content. Hosted sources and authenticated polling need their own credentials.

Trusted host code can inspect `ctx.get('dshMcpEvents').status()`, or pause/resume a rule with `cancel(id)` and `resume(id)`. Cancellation survives restart. Let pending and in-flight tasks finish, then pause the rule before editing its policy. A different event stream or Session needs a new ID. To uninstall, pause the route, finish in-flight work, and use the bundled CLI to run `dsh plugin --profile desktop remove dsh-mcp-events`. The private SQLite file retains its history. See [architecture and recovery](docs/ARCHITECTURE.md) and the [local demo](docs/DEMO.md). Run `npm test` with Node 24 for regression tests.

V0.4 introduced schema-based Poll arguments, filtered field mapping and event preview. [Configuration and examples](docs/GENERIC.md)

[Advanced event scheduling](docs/SCHEDULING.md) covers optional grouping, quiet windows, Session priority, expiry and database upgrades.

[V0.6 reliability measurements and reproduction](docs/V0.6-RELIABILITY.md)

## Upgrade, rollback and removal

Run the installer from a trusted checkout. Keep the previous tarball and its checksum. In Desktop, pause subscriptions and let in-flight tasks finish. Quit the host, save the profile's `cordis.patch.yml` and copy the private queue database and any SQLite sidecar files together before changing versions. Old routes load with their existing IDs, cursors and wake reservations. RC2 marks the queue as schema 5 when an existing destination is first changed. RC1 can read the pre-change schema 4 backup.

```powershell
.\scripts\install.ps1 -Package .\dist\dsh-mcp-events-1.0.0-rc.4.tgz
.\scripts\install.ps1 -Action Verify
# Select the previous trusted tarball to roll back the package
.\scripts\install.ps1 -Package .\dist\dsh-mcp-events-0.9.0-dev.1.tgz
.\scripts\install.ps1 -Action Uninstall
```

Uninstall checks that the package and bundle registration are gone. Profile overrides and private receipts stay on disk. An ID-based override as in the example remains dormant after removal and is applied again on reinstall. Disable any additional standalone plugin loader you added manually. Reverting an old database also reverts its replay protection. If any deliveries occurred after the backup, keep the current database and reconcile the affected receipts with upstream before resuming. A downgrade to a build without the authorization recheck also restores that build's behavior. Keep affected subscriptions paused.
