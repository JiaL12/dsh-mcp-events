# Running a local Events server

In the component settings choose **Add connection → stdio**. Select an executable installed from a trusted source. Enter its absolute path, the absolute working directory, arguments as a JSON array, and the credential scope as a JSON object. Check the launch authorization and save. Editing the arguments, command, working directory or credential bindings clears the checkbox. Test Connection starts the program and reads its Events catalog. Dry Run uses a previously discovered descriptor and a local sample.

For the official Everything Server, use a separately installed Node executable, the absolute path to the installed server's `dist/index.js`, and the literal second argument `stdio`. Create the working directory first. The following example is a settings entry; replace all paths with paths on your system.

```json
{
  "id": "everything-local",
  "stdio": {
    "authorized": true,
    "command": "/usr/bin/node",
    "args": ["/opt/mcp/server-everything/dist/index.js", "stdio"],
    "cwd": "/opt/mcp/runtime",
    "credentialEnv": {}
  }
}
```

Select that connection when creating a subscription. Poll and Push use the same SQLite checkpoints, filtering, deduplication, event queue and Session routing as HTTP. Auto selects from the server's advertised modes. A webhook callback requires an HTTP connection. Standard MCP servers also need to implement the Events extension to serve subscriptions.

To repeat the official two-subscription test, pass the installed server entry point and an existing private evidence directory to the demo. It creates a fresh database, starts the real server, kills its own child to exercise recovery, and records simulated Agent handoffs and process IDs.

```sh
node demo/everything-stdio.mjs /opt/mcp/server-everything/dist/index.js /path/to/evidence
```

## Process and credential ownership

The first live consumer starts a process. Concurrent subscriptions and discovery views with the same launch specification share it. Pausing a subscription cancels its stream. Closing the last consumer or unloading the plugin closes stdin, waits for exit and escalates termination if necessary. On a crash, pending requests fail and the existing acquisition backoff retries using the durable route cursor. A new command, working directory, argument list or credential reference changes the stream identity and requires a new subscription ID. Existing host-managed stdio entries are never imported or started.

Supply only credential references such as `{"MAIL_TOKEN":"MAIL_READ_ONLY"}`. Values resolve from the public DSH credentials service for each new process. Updating a credential leaves the environment of an already-running process unchanged. To revoke it, revoke the upstream grant and stop all consumers of that launch (or unload the plugin). The child receives only the configured bindings and, on Windows, the system root. Keep secrets out of argv. The launcher uses direct spawn with literal arguments, a hidden window on Windows, and no shell expansion.

Use a program, its modules and its working directory that your Agent cannot rewrite. The local program runs with the desktop user's OS privileges. A server which deliberately daemonizes descendants needs separate OS supervision. Scope credentials to the upstream permissions required for the authorized subscriptions. Events from the child still pass through the same projection and routing rules as remote events.

Cursor durability and upstream replay are separate. A server may keep its events only in process memory or have no replay cursor. After a crash inspect the server's truncation flag and the plugin's gap diagnostics. A client cannot reconstruct events that the upstream never persisted.

## Possible DSH public interfaces

- A reference-counted MCP client lease by configured server ID, allowing typed extension requests, correlated notifications and cancellation. The host would own process lifecycle, transport multiplexing and discovery. Plugin removal would cancel only that plugin's streams.
- An authorization broker bound to the tuple of plugin, server, resource and scope. It could perform authorized requests, coordinate refresh and report revocation without exposing refresh tokens or provider storage.
- A native Session navigation target with optional message ID or turn ID. The host can resolve archived history, select the message and report a missing target through the same public API.

