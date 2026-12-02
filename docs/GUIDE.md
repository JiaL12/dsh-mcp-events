# Getting your first event

A **connection** points to an MCP server that advertises events. An **event** is one occurrence, such as a newly opened Issue. A **subscription** selects the occurrences to keep. A **Session** is the DSH conversation where an authorized task runs and leaves its tool history. Its workspace and sandbox govern file access.

## Configure once and check the result

1. In Desktop, open **Plugins → dsh-mcp-events → Included components → dsh-mcp-events**. The connection form opens on first use. Select an existing DSH HTTP MCP configuration when available, or enter the MCP endpoint. The plugin suggests a connection ID. For an authenticated service, enter the name of its DSH bearer credential, e.g. `BRIDGE_MCP_SECRET`. Provision the value in DSH's credential store or the environment of the process that starts DSH.
2. Choose **Save and configure first subscription**. For subsequent subscriptions use **Subscribe to this connection** on the source row. Select an advertised event or its editable preset. A catalog with a single supported entry selects it automatically. Check the subscription arguments and displayed filters. The plugin generates the subscription ID. You can name it yourself under **Transport, verification and scheduling**.
3. **Save subscription** to record events. Once polling starts, produce a fresh event upstream. Open **Event history** on the subscription row and expand the receipt to see the stored projection.
4. To run a task, choose **Edit → Wake the Agent** on that row. Choose an existing Session to use its workspace, or select **Create a dedicated Session on first delivery** and specify its workspace. To produce a file, both the subscription and the host Session must allow workspace writes. A freshly created Session inherits host permissions. The plugin checks them before handoff.
5. Review **Authorized task** and specify the intended result. For a file check, set a simple filename inside the workspace and the required literal in advanced settings. The plugin supplies the delivery-specific receipt requirement to the Agent. Pause this subscription, save, resume and produce a new event. History shows delivery, execution and verification separately. Open the native receipt to inspect the matching Session when available.

## Connecting an external source

**Existing Bridge.** Ask its operator for the MCP endpoint, an approved bearer credential reference and the authorized source. Compatible DSH HTTP entries supply the endpoint and credential reference directly. Host-managed OAuth, arbitrary private headers, secret-bearing URLs and existing stdio processes cannot be imported automatically. A separate local stdio process requires explicit command, arguments, working directory and credential scope.

Bridge 0.11.0 requires Node.js 22.12 or newer. Create or select an authorized Hookdeck Event Gateway project and obtain its project API key and signing secret.

**New Bridge.** In an isolated Node.js project install `@hookdeck/mcp-events-bridge`. Use the official Quick start's `bridge.config.ts` and enable only the required source. Configure `HOOKDECK_API_KEY`, `HOOKDECK_SIGNING_SECRET` and the source-specific credential in the Bridge environment. From its project directory run `npx mcp-events-bridge setup` and then `npx mcp-events-bridge serve`. Authorizing setup allows it to create or update provider webhooks and Event Gateway resources. Keep the service running. Provision the same `BRIDGE_MCP_SECRET` for DSH and enter its credential name in the form. **Test connection** checks authenticated discovery. Poll works without an inbound DSH port. Opting into Webhook delivery requires separate authorization for a callback, signing secret and loopback port. [Official Bridge setup and sources](https://github.com/hookdeck/mcp-events-bridge#quick-start) · [Signed local callback configuration](TRANSPORTS.md)

### GitHub Issue → local diagnosis

Enable the GitHub source for one repository and its issues event. Automatic registration needs a repository-scoped token with Webhooks read/write. If the task reads Issue contents, authorize a separate Issues read tool scoped to that repository. Select the GitHub Issues preset and enter the real `owner/repo`. It selects opened Issues and passes repository, action and number. A suitable task is “Read this Issue by number and write a diagnosis to issue-report.md.” Open a new Issue after subscribing. Compare its number with the receipt, the read-tool result and the report.

### Inbound email → local triage

Enable receiving for a Resend domain and configure its inbound routing. Supply the Bridge with a Resend API key that can register the webhook. Choose the advertised `resend.email.received` event and the Incoming mail preset. Set the actual recipient address. The preset projects mail ID and sender and requires at least one attachment. Remove that condition under field mapping to accept ordinary mail. Send a matching test message and inspect the receipt. An optional authorized task can record the mail reference locally. Reading the body, downloading attachments and sending replies each require appropriate separate tools and permissions.

### Server alert → operations report

Connect a monitor or adapter advertising `monitor.alert` with environment, host and CPU percentage. Choose the Server alerts preset and set the environment. The preset passes host and reading at CPU ≥ 90%. An optional task can write the reading to a local report. Send a real measurement and inspect whether it passed or was filtered. For another monitoring schema, select its actual advertised event and map its own fields.

### Experiment completion → research receipt

The experiment runner must hand a completed result to an Events server. The included regression adapter exposes project, run, sample count and RMSE. Select Experiment results and set the project (`linear-fit` for the included adapter). The preset passes run ID and count when there are ≥ 20 samples. Select `metrics.rmse` if the task needs it. Authorize a local receipt, run the experiment once after polling starts and match its run ID to the receipt and report.

**Using the existing local adapters.** From the repository root set `$result` to a new file path inside an existing private test directory. Run `node demo/experiment-server.mjs "$result"` and connect to `http://127.0.0.1:PORT/mcp` using the printed port. Once subscribed, set the same variable in a second PowerShell window and run `node demo/run-regression.mjs "$result"`. For a CPU measurement, append `monitor` to the server command and use `node demo/monitor-cpu.mjs "$result" staging` as producer. The adapters expose the most recent result file. A production source needs its own durable stream for replay.

## When an event stops progressing

- **401 or 403 during connection testing.** Verify that the referenced DSH credential matches this Bridge and that its provider account can access the selected source. The model API key and provider tokens serve separate purposes.
- **Polling with a pending event.** Read the diagnosis on the subscription row. Session directory, host sandbox root, access mode and additional writable roots have separate checks. Edit the destination directly. If there are untouched waiting events, confirm their new destination. A started or still-held handoff must finish before moving it.
- **Multiple subscriptions.** Edit, pause and view history on each row. Drafts can remain open independently. Duplicate creates another rule with record-only permissions.
- **Rollback.** With the plugin stopped, back up the queue database and its matching configuration before upgrading. RC2 marks the database v5 on the first destination change to preserve historical Session attribution. Restore the matching pre-change backup when returning to RC1.

Choose **Delete** on the subscription row to review waiting events. Confirmation skips only events with no handoff attempt and removes the subscription. An outstanding handoff or held task blocks removal.
