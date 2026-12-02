# Delivery modes

DeepSeek Harness Desktop 0.2.2-rc.5 · MCP 2026-07-28 over Streamable HTTP or authorized stdio · Events extension (SEP-3415, Beta).

| Mode | Connection and recovery |
| --- | --- |
| Poll | Outbound requests use the last SQLite cursor. The server supplies the next interval and reports truncation. |
| Push | One long-lived `events/stream` request per subscription. HTTP uses SSE. Local stdio multiplexes newline-delimited JSON-RPC on the shared child process. The client checks the request ID on notifications, and commits active, event and heartbeat cursors. Three missed granted heartbeat intervals close the stream. Reconnect uses jittered backoff and the last committed cursor. |
| Webhook | An operator authorizes a callback URL, a dedicated loopback port and a signing credential. The client requests a lease, refreshes before its deadline, and attempts explicit unsubscribe on orderly shutdown. Abrupt exit relies on upstream expiration. |

In the component settings, discover the event and choose its advertised delivery mode. Auto prefers Poll for existing subscriptions, then Push, then Webhook if callback settings exist. To switch an existing route, select it and edit **Delivery mode**. Preserve the subscription ID, event, arguments and worker policy. All modes commit event identity, projected payload and cursor in SQLite before the task worker can wake a Session. The deduplication key covers the subscription and upstream event ID. A server must supply stable IDs and compatible cursors across modes. An event with a null cursor has no replay guarantee. History distinguishes server-reported gaps and reconnects without a replay position. An unresolved callback teardown can leave a remote lease until expiration.

An operator can set the optional integer `maxAgeMs` on a subscription. For example, `300000` asks the server to replay at most five minutes from a saved cursor on Poll, Push and Webhook subscribe/renewal. A shorter replay deliberately skips older upstream events. The plugin records the server's `truncated` signal as a gap and continues from the returned checkpoint. An empty setting omits the bound. A null cursor already starts from now. The setting has no effect on previously accepted tasks.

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

The plugin starts a loopback listener only when a Webhook route is explicitly configured and selected. TLS termination, public routing and DNS belong to the operator. Optional asymmetric server signatures and dynamic OAuth remain outside the production transport. See [stdio](STDIO.md) and [catalog notifications](ECOSYSTEM.md) for additional connection options. Verification identifies the delivering MCP server; it does not grant permissions to text in an event.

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

## Beta interoperability audit

The Beta Cursor Lifecycle section makes an omitted cursor equivalent to null on requests, replies and delivery envelopes. Poll pages, active/heartbeat/event Push frames, midstream active gaps, Webhook subscribe/refresh results, business deliveries and gap controls all accept it. A null watermark clears a prior resumable position. The next connection starts from now. Cursor strings stay opaque. Catalog pagination uses the separate core field `nextCursor`.

An occurrence requires object-valued data. Backlog pages with an advancing cursor drain immediately. A missing or repeated watermark on a backlog page preserves its events and applies the polling floor to avoid spinning. A finite Webhook grant can be shorter than 100 ms; an elapsed grant is unusable. The client requests a finite TTL, so a no-expiry grant is invalid for this request. Structured termination errors for a removed event or replaced schema trigger rediscovery and policy validation; revocation blocks the route. A malformed termination cannot disable a route.

Scope: Streamable HTTP, bounded JSON/SSE, HMAC-v1 Webhooks. Push gaps use a fresh active frame. Webhook delivery timestamps can arrive out of order and never order local admission. Local stdio supports Poll and Push. The editor subscribes to catalog changes when advertised. Asymmetric signers and general JSON Schema evaluation are outside the supported scope. Unrecognized projection schemas fail closed. Resource caps and locally authorized credential, receiver and field restrictions still apply.

At each Webhook lease renewal the receiver resolves the local signing reference again. The renewal supplies the current key to the upstream; callbacks with only the old signature are rejected after the switch. An absent or malformed key pauses new handoffs and the receiver attempts to unsubscribe. Renewal can be up to one hour away. Pause the subscription for immediate local suspension. Upstream redelivery or replay is needed for deliveries missed during rotation.
