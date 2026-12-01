# dsh-mcp-events

An opt-in Cordis plugin for DeepSeek Harness. A matching external event can wake one pre-authorized Session. The SQLite queue survives process restarts. Tested host: Windows Desktop DSH **0.2.2-rc.5**, Node 24. Transport: Streamable HTTP Poll, MCP **2026-07-28** and the beta Events extension. **v0.2.1 Developer Preview**. [简体中文](README.zh-CN.md)

## From a GitHub Issue to a local diagnosis

A maintainer can authorize one Session to investigate new Issues in a test repository. When a reporter says an empty title crashes a form, the Session can read that Issue and write a local report separating the observation, likely cause and a proposed regression test.

In the release-candidate trial, a real GitHub Issue reached DSH on the first delivery. The isolated host lacked its model credential. After configuring it, we requested redelivery of the same event from GitHub. In the final run, DeepSeek Flash called the host’s scoped Issue reader and report writer. Three model requests succeeded. The report included a reference available only in the Issue body. That run took 12.5 seconds from Poll receipt to report verification. The diagnostic tools are supplied by the host. [Live acceptance procedure](docs/LIVE.md) · [Local demo](docs/DEMO.md)

**Architecture**　GitHub → Hookdeck signature verification → Bridge Poll → atomic SQLite event and cursor commit → Session and sandbox checks → Agent wake. This preview supports Poll. The host must run and load the target Session. Recovery across two independent stores can repeat effects, so design tasks for safe retries. [Architecture and recovery](docs/ARCHITECTURE.md)

## Install on Windows

From the source directory, run the following in PowerShell. The script builds a local tarball, invokes the Desktop-bundled CLI and checks the installed package. It detects a running Desktop or the default application folder. For a custom installation set `DSH_DESKTOP_DIR` to the folder containing `DeepSeek Harness.exe`.

```powershell
.\scripts\install.ps1
# With a prebuilt archive (no npm pack step)
.\scripts\install.ps1 -Package .\dist\dsh-mcp-events-0.2.1.tgz
```

Open Desktop once to initialize its profile. After its tasks finish, fully quit Desktop before installing. Installation defaults to the Desktop profile and enables zero subscriptions. To trial an isolated profile, open a fresh shell, set `DSH_HOME` to a new directory and add `-Profile sdk`. The SDK profile initializes automatically. A new Desktop home needs the Desktop initialization step.

## Configure and verify

1. Keep the target Session open. Obtain its exact ID from the host's session details or its session-log header. Use a dedicated local workspace and its existing sandbox mode.
2. Append the rule from [example.patch.yml](docs/example.patch.yml) to the selected profile's `cordis.patch.yml` under `DSH_HOME/profiles/<profile>` (default home `~/.dsh`). An empty patch list `[]` can be replaced with the rule. Keep existing list entries. Fill the endpoint, repository in both locations, actual session ID, workspace and a private state file outside that workspace.
3. Set `BRIDGE_MCP_SECRET` in DSH's credential store or the launching process environment. For a GitHub diagnostic, pre-authorize a read-only Issue tool and a report location. Review [security](SECURITY.md) and [GitHub acceptance](docs/LIVE.md).
4. Run the bundled CLI with `plugin --profile desktop list dsh-mcp-events --depth 0` to verify the package. Reopen Desktop and check its plugin status. The SDK supports `--profile sdk --dump-config` for composition. Initialize polling before opening the test Issue. Verify the report, its Issue number and content. Hosted sources and authenticated polling need their own credentials.

Trusted host code can inspect `ctx.get('dshMcpEvents').status()`, or pause/resume a rule with `cancel(id)` and `resume(id)`. Cancellation survives restart. Change the rule ID when changing authorization. To uninstall, remove its configuration entry and use the bundled CLI to run `dsh plugin --profile desktop remove dsh-mcp-events`. The private SQLite file retains its history. See [architecture and recovery](docs/ARCHITECTURE.md) and the [local demo](docs/DEMO.md). Run `npm test` with Node 24 for regression tests.
