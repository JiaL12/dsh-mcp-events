# Delivery modes

DeepSeek Harness Desktop 0.2.2-rc.5 · MCP Streamable HTTP 2026-07-28 · Events extension (SEP-3415, Beta).

| Mode | Connection and recovery |
| --- | --- |
| Poll | Outbound requests use the last SQLite cursor. The server supplies the next interval and reports truncation. |
| Push | One outbound HTTP POST to `events/stream` per subscription. The client incrementally decodes SSE, checks the request ID on notifications, and commits active, event and heartbeat cursors. Three missed granted heartbeat intervals close the stream. Reconnect uses jittered backoff and the last committed cursor. |
| Webhook | An operator authorizes a callback URL, a dedicated loopback port and a signing credential. The client requests a lease, refreshes before its deadline, and attempts explicit unsubscribe on orderly shutdown. Abrupt exit relies on upstream expiration. |

In the component settings, discover the event and choose its advertised delivery mode. Auto prefers Poll for existing subscriptions, then Push, then Webhook if callback settings exist. To switch an existing route, select it and edit **Delivery mode**. Preserve the subscription ID, event, arguments and worker policy. All modes commit event identity, projected payload and cursor in SQLite before the task worker can wake a Session. The deduplication key covers the subscription and upstream event ID. A server must supply stable IDs and compatible cursors across modes. An event with a null cursor has no replay guarantee. History distinguishes server-reported gaps and reconnects without a replay position. An unresolved callback teardown can leave a remote lease until expiration.

## Webhook setup

1. Arrange an operator-controlled HTTPS endpoint forwarding to `127.0.0.1:<port>`. A distinct URL, local port and signing credential are required for each Webhook route.
2. Use a bearer credential reference on the MCP connection. Generate a separate signing secret locally with a cryptographically secure random generator (32 random bytes encoded as base64, prefixed with `whsec_`). Store the value in DSH credentials or the host environment. Enter only its credential name in the UI.
3. Select Webhook, enter the public HTTPS URL, loopback port (1024–65535) and signing credential name. If the forwarded path differs from the public path, enter the local forward path explicitly. Start in observation mode to inspect actual occurrences before authorizing a task.
4. The receiver verifies Standard Webhooks HMAC-SHA256 against the raw HTTP body and requires a signed timestamp within five minutes. It checks the returned subscription ID for deliveries. A verified challenge can be answered before the subscribe response arrives. Replay receipts survive restart through the timestamp validity window; business-event deduplication lasts for the lifetime of the queue. A successful delivery is acknowledged after its SQLite transaction commits.

For a local Hookdeck Bridge, use its official signed callback mechanism with a dedicated agent name, port and source:

```powershell
mcp-events-bridge callback-url create --agent dsh_lab --name issues --port 18482 --path /events --secret-env LAB_EVENTS_SIGNING_SECRET
```

Use the HTTPS URL returned by Event Gateway and enter `/events` as the local forward path. The gateway checks the signature and the plugin checks it again against the forwarded body. Configure the official Hookdeck CLI for the test project. Running a local agent forwarder is an operator action. This plugin does not provision public resources or launch a tunnel.

Example settings fragment (operator supplies actual values):

```json
{
  "transport": "webhook",
  "webhook": {
    "url": "https://events.example.org/dsh/lab",
    "port": 18482,
    "path": "/events",
    "secretRef": "LAB_EVENTS_SIGNING_SECRET"
  }
}
```

The plugin starts a loopback listener only when a Webhook route is explicitly configured and selected. TLS termination, public routing and DNS belong to the operator. Optional asymmetric server signatures, stdio streaming, automatic catalog-change subscriptions and dynamic OAuth are outside this preview. Verification identifies the delivering MCP server; it does not grant permissions to text in an event.

## Reproduction

Run `npm test` on Node 24+. The transport tests use a local signed sender and a real loopback HTTP receiver. To exercise an independent implementation, install the official Everything Server 2.4.0 in a test directory, then run:

```powershell
node demo/everything-faults.mjs <path-to-server-everything/dist/index.js>
```

The demo launches the official server on loopback, receives clock ticks, kills and restarts the server, kills the client process, and resumes with Poll using the same SQLite file. It checks unique event keys and continuous tick coverage. It prints the temporary evidence directory.

## References

- [MCP Events Beta specification](https://github.com/modelcontextprotocol/ext-events/blob/main/specification/beta/events/events.mdx)
- [Everything Server features](https://github.com/modelcontextprotocol/servers/blob/main/src/everything/docs/features.md)
- [Hookdeck MCP Events Bridge](https://github.com/hookdeck/mcp-events-bridge)
- [pi-mcp-events](https://github.com/pratikgajjar/pi-mcp-events)
